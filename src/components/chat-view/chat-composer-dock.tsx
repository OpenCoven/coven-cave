"use client";

import type { AriaAttributes, Dispatch, KeyboardEvent, MutableRefObject, RefObject, SetStateAction, SyntheticEvent } from "react";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import type { AccessGrantTarget, ChatBuildAccess, ChatGrantUndo } from "@/lib/chat-access-escape";
import { projectNameForRoot } from "@/lib/chat-add-project";
import {
  MAX_CHAT_ATTACHMENTS,
  stripPreviewOnlyAttachmentFieldsKeepingImages,
  type ChatAttachment,
} from "@/lib/chat-attachments";
import { LOCAL_HOST_ID } from "@/lib/chat-hosts";
import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import type { ChatModelState } from "@/lib/chat-model-state";
import { buildQuotedPrompt, type ReplyTarget } from "@/lib/chat-reply";
import { sendSpeedControls } from "@/lib/chat-speed";
import type { Turn } from "@/lib/chat-turn-state";
import type { ChatHistoryState } from "@/lib/chat/history-load";
import {
  COMMAND_CONTROL_DEFAULTS,
  DEFAULT_PERMISSION_MODE,
  type CommandPermissionMode,
} from "@/lib/command-controls";
import { MAX_FILE_MENTIONS } from "@/lib/file-mention";
import { Icon } from "@/lib/icon";
import type { ModelControlCapability, ModelControlFamily, ModelControlValues } from "@/lib/model-control-capabilities";
import { isOmnigentHostOptionId } from "@/lib/omnigent/ids";
import type { KeySymbols } from "@/lib/platform-keys";
import { promptIconName } from "@/lib/prompt-icon";
import type { PromptOption } from "@/lib/slash-prompt";
import { skillComposerInsertion, type SkillOption } from "@/lib/slash-skill";
import type { CaveProject } from "@/lib/cave-projects-types";
import type { Familiar, SessionRow } from "@/lib/types";
import type { useChatSpeed } from "@/lib/use-chat-speed";
import { readComposerDraft, writeComposerDraft } from "@/lib/use-composer-draft";
import type { usePromptEnhance } from "@/lib/use-prompt-enhance";
import type { useRuntimeModelInventory } from "@/lib/use-runtime-model-options";
import type { useDictation } from "@/lib/voice/use-dictation";
import { ChatAccessBar } from "@/components/chat-access-bar";
import { UnrestrictedBanner } from "@/components/chat-unrestricted";
import { ChatModelReplacedNotice } from "@/components/chat-model-replaced-notice";
import { ChatSendLater } from "@/components/chat-send-later";
import { ChatSpeedResetNotice } from "@/components/chat-speed-reset-notice";
import { ComposerActionsMenu } from "@/components/composer-actions-menu";
import { ComposerAttachmentFeedback } from "@/components/composer-attachment-feedback";
import { ComposerContextChips } from "@/components/composer-context-pill";
import { EnhanceControl, EnhanceStrip } from "@/components/composer-enhance";
import { LinkedContextRow } from "@/components/composer-linked-work-actions";
import { ComposerMarkdownLayer } from "@/components/composer-markdown-layer";
import { ComposerModeTabs } from "@/components/composer-mode-tabs";
import type { ComposerOptionSection } from "@/components/composer-options-menu";
import { ComposerSubmitButton } from "@/components/composer-submit-button";
import { placeholderFor } from "@/components/home/home-destinations";
import { ModelInventoryFeedback } from "@/components/model-inventory-feedback";
import { SkillDetailPreview } from "@/components/skill-detail-preview";
import { Button } from "@/components/ui/button";
import type { SlashCommand } from "@/lib/slash-commands";
import { AttachmentThumb, formatAttachmentBytes } from "../chat-attachment-cards";
import { MobileChatActionStrip } from "../chat-view-mobile-chrome";
import type {
  ComposerResponseSpeed,
  ComposerThinkingEffort,
  FailedSend,
  QueuedChatMessage,
} from "./chat-view-helpers";
import {
  ChatPickerOption,
  ComposerContextMeter,
  renderSkillOptionContent,
} from "./chat-view-meta-line";

export interface ChatComposerDockProps {
  familiar: Familiar;
  sessionId: string | null;
  session: SessionRow | null | undefined;
  turns: Turn[];
  turnsRef: MutableRefObject<Turn[]>;
  activePath: Turn[];
  activeLeafId: string;
  activePendingTurn: Turn | undefined;
  lastSettledAssistantTurn: Turn | undefined;
  historyState: ChatHistoryState;
  historyDenied: boolean;
  offlineReadOnly: boolean;
  flowBackedSession: boolean;
  inlineComposer: boolean;
  busy: boolean;
  canStop: boolean;
  replySettling: boolean;
  isMobile: boolean;
  composerOnEdge: boolean;
  keys: KeySymbols;
  firstUse: ReturnType<typeof import("@/components/first-use-provider").useFirstUse>;
  guidanceLabel: string;
  // Project & linked context
  projects: CaveProject[];
  resolvedProjectId: string;
  projectIdDraft: string | null;
  setProjectIdDraft: (projectId: string) => void;
  createProject: (name: string, root: string) => Promise<CaveProject | null>;
  createProjectOrThrow: (name: string, root: string) => Promise<CaveProject>;
  activeProjectRoot: string;
  requestProjectRoot: string;
  projectLaunchReady: boolean;
  setupCandidateRoot: string | null;
  setupBannerDismissed: boolean;
  onOpenProjectSetup: (root: string) => void;
  onDismissSetupBanner: () => void;
  linkedContext: ChatLinkedContext | null;
  setLinkedContext: Dispatch<SetStateAction<ChatLinkedContext | null>>;
  onOpenTask?: (taskId: string) => void;
  onOpenUrl?: (url: string) => void;
  // Model, runtime, speed, access
  modelHarness: string;
  modelState: ChatModelState | null;
  pendingModelOverrideState: string | undefined;
  composerModelValue: string;
  composerModelOptions: ReturnType<typeof useRuntimeModelInventory>["models"];
  composerModelInventory: ReturnType<typeof useRuntimeModelInventory>;
  contextRowModel: string | null;
  modelMenuRequest: { from: HTMLElement; menu?: "runtime" } | null;
  onModelMenuRequest: Dispatch<SetStateAction<{ from: HTMLElement; menu?: "runtime" } | null>>;
  promotableModel: string | null;
  onPromoteModelToDefault: () => void;
  modelCapabilities: readonly ModelControlCapability[];
  modelControls: ModelControlValues;
  handleModelControlChange: (family: ModelControlFamily, value: string | null) => void;
  handleSelectRuntime: (runtime: string) => void;
  handleSelectModel: (modelId: string | null) => void;
  chatSpeed: ReturnType<typeof useChatSpeed>;
  runtimeHost: string | null;
  composerHostValue: string;
  onRuntimeHostChange: (host: string | null) => void;
  composerResponseSections: ComposerOptionSection[];
  thinkingEffort: ComposerThinkingEffort;
  responseSpeed: ComposerResponseSpeed;
  effectivePermissionMode: CommandPermissionMode;
  /** Confirmed for this chat only (#7178). */
  unrestrictedActive: boolean;
  onEndUnrestricted: () => void;
  accessProject: CaveProject | null;
  grantableProject: CaveProject | null;
  buildReach: string | null;
  buildAccess: ChatBuildAccess | null;
  latestPlanReady: boolean;
  accessActionBusy: boolean;
  grantUndo: ChatGrantUndo | null;
  onSwitchToBuild: () => void;
  onBuildPlan: () => void;
  grantChatProjectWrite: (retry: boolean, target?: AccessGrantTarget | null) => Promise<void>;
  onUndoGrant: () => void;
  onDismissGrantUndo: () => void;
  onUpdateCoven: () => void;
  // Composer mode & input
  composerMode: "chat" | "board" | "plan";
  planSelected: boolean;
  modeTabsId: string;
  modePanelId: string;
  onComposerModeChange: (next: "chat" | "board" | "plan") => void;
  input: string;
  onInputChange: (next: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  latestResponseControlRef: RefObject<HTMLButtonElement | null>;
  composerDecorated: boolean;
  onComposerDecoratedChange: (next: boolean) => void;
  engageComposer: () => void;
  restComposerAfterPress: (dock: Element) => void;
  onComposerKey: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onSyncComposerCaret: (e: SyntheticEvent<HTMLTextAreaElement>) => void;
  onPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  recommendedNextPath: { prompt: string } | null;
  // Drafts, reply, queue, attachments
  replyTarget: ReplyTarget | null;
  onCancelReply: () => void;
  pendingBranchParent: string | null | undefined;
  onClearScheduledSendState: () => void;
  legacyDraft: string;
  composerDraftKey: string;
  scopedDraftKey: string;
  retiredRailDraftKey: string | null;
  onClearLegacyDraft: () => void;
  canRestoreHomeDraft: boolean;
  onRestoreHomeDraft: () => void;
  attachments: Array<ChatAttachment & { id: string }>;
  attachmentsReading: boolean;
  attachmentNotice: string | null;
  restoreNotice: string | null;
  mentionNotice: string | null;
  mentionsPending: boolean;
  mentionedFiles: string[];
  mentionRoot: string;
  onDismissAttachmentNotice: () => void;
  onClearDraftNotices: () => void;
  onRemoveAttachment: (id: string) => void;
  fileInputRef: RefObject<HTMLInputElement | null>;
  queuedMessages: QueuedChatMessage[];
  steerQueuedMessage: (id: string) => void;
  removeQueuedMessage: (id: string) => void;
  // Autocomplete menus
  mentionOpen: boolean;
  mentionListboxId: string;
  mentionMatches: string[];
  mentionActiveIdx: number;
  activeMentionOptionRef: RefObject<HTMLButtonElement | null>;
  onHighlightMention: (idx: number) => void;
  selectMention: (file: string) => void;
  mentionAriaOverrides: AriaAttributes;
  menuOpen: boolean;
  slashListboxId: string;
  slashIdx: number;
  activeSlashOptionRef: RefObject<HTMLButtonElement | null>;
  onHighlightSlash: (idx: number) => void;
  modelMenuActive: boolean;
  modelOptions: Array<{ id: string; label: string }> | null;
  skillMenuActive: boolean;
  skillOptions: SkillOption[] | null;
  promptMenuActive: boolean;
  promptOptions: PromptOption[] | null;
  slashSuggestions: SlashCommand[];
  skillCommandRows: SkillOption[];
  onAppendSystem: (text: string) => void;
  onInvokeSkillOption: (skill: SkillOption) => void;
  onInsertPrompt: (prompt: PromptOption) => void;
  onCompleteCommand: (name: string, hasArg: boolean) => void;
  // Enhance, dictation, voice, auto, send/stop
  promptEnhance: ReturnType<typeof usePromptEnhance>;
  dictation: ReturnType<typeof useDictation>;
  autoModeSelected: boolean;
  autoMissionActive: boolean;
  lastFailedSend: FailedSend | null;
  voiceCallPending: boolean;
  onToggleMobileAutoMode: () => void;
  onRetryLastSend: () => void;
  onRetryHistory: () => void;
  cancelSend: () => void;
  onSummarizeSession: () => void;
  openVoiceCall: () => Promise<void>;
  setPromptSnippetsOpen: (open: boolean) => void;
  setSaveTemplateSeed: (seed: string | null) => void;
  send: () => Promise<void>;
  announce: (message: string) => void;
}

export function ChatComposerDock({
  familiar,
  sessionId,
  session,
  turns,
  turnsRef,
  activePath,
  activeLeafId,
  activePendingTurn,
  lastSettledAssistantTurn,
  historyState,
  historyDenied,
  offlineReadOnly,
  flowBackedSession,
  inlineComposer,
  busy,
  canStop,
  replySettling,
  isMobile,
  composerOnEdge,
  keys,
  firstUse,
  guidanceLabel,
  projects,
  resolvedProjectId,
  projectIdDraft,
  setProjectIdDraft,
  createProject,
  createProjectOrThrow,
  activeProjectRoot,
  requestProjectRoot,
  projectLaunchReady,
  setupCandidateRoot,
  setupBannerDismissed,
  onOpenProjectSetup,
  onDismissSetupBanner,
  linkedContext,
  setLinkedContext,
  onOpenTask,
  onOpenUrl,
  modelHarness,
  modelState,
  pendingModelOverrideState,
  composerModelValue,
  composerModelOptions,
  composerModelInventory,
  contextRowModel,
  modelMenuRequest,
  onModelMenuRequest,
  promotableModel,
  onPromoteModelToDefault,
  modelCapabilities,
  modelControls,
  handleModelControlChange,
  handleSelectRuntime,
  handleSelectModel,
  chatSpeed,
  runtimeHost,
  composerHostValue,
  onRuntimeHostChange,
  composerResponseSections,
  thinkingEffort,
  responseSpeed,
  effectivePermissionMode,
  unrestrictedActive,
  onEndUnrestricted,
  accessProject,
  grantableProject,
  buildReach,
  buildAccess,
  latestPlanReady,
  accessActionBusy,
  grantUndo,
  onSwitchToBuild,
  onBuildPlan,
  grantChatProjectWrite,
  onUndoGrant,
  onDismissGrantUndo,
  onUpdateCoven,
  composerMode,
  planSelected,
  modeTabsId,
  modePanelId,
  onComposerModeChange,
  input,
  onInputChange,
  inputRef,
  latestResponseControlRef,
  composerDecorated,
  onComposerDecoratedChange,
  engageComposer,
  restComposerAfterPress,
  onComposerKey,
  onSyncComposerCaret,
  onPaste,
  recommendedNextPath,
  replyTarget,
  onCancelReply,
  pendingBranchParent,
  onClearScheduledSendState,
  legacyDraft,
  composerDraftKey,
  scopedDraftKey,
  retiredRailDraftKey,
  onClearLegacyDraft,
  canRestoreHomeDraft,
  onRestoreHomeDraft,
  attachments,
  attachmentsReading,
  attachmentNotice,
  restoreNotice,
  mentionNotice,
  mentionsPending,
  mentionedFiles,
  mentionRoot,
  onDismissAttachmentNotice,
  onClearDraftNotices,
  onRemoveAttachment,
  fileInputRef,
  queuedMessages,
  steerQueuedMessage,
  removeQueuedMessage,
  mentionOpen,
  mentionListboxId,
  mentionMatches,
  mentionActiveIdx,
  activeMentionOptionRef,
  onHighlightMention,
  selectMention,
  mentionAriaOverrides,
  menuOpen,
  slashListboxId,
  slashIdx,
  activeSlashOptionRef,
  onHighlightSlash,
  modelMenuActive,
  modelOptions,
  skillMenuActive,
  skillOptions,
  promptMenuActive,
  promptOptions,
  slashSuggestions,
  skillCommandRows,
  onAppendSystem,
  onInvokeSkillOption,
  onInsertPrompt,
  onCompleteCommand,
  promptEnhance,
  dictation,
  autoModeSelected,
  autoMissionActive,
  lastFailedSend,
  voiceCallPending,
  onToggleMobileAutoMode,
  onRetryLastSend,
  onRetryHistory,
  cancelSend,
  onSummarizeSession,
  openVoiceCall,
  setPromptSnippetsOpen,
  setSaveTemplateSeed,
  send,
  announce,
}: ChatComposerDockProps) {
  const composerPopoverPlacement = inlineComposer ? "bottom-start" : undefined;
  const composerAutocompletePosition = inlineComposer ? "top-full mt-2" : "bottom-full mb-2";

  const linkedContextRow = (
    <LinkedContextRow
      linkedContext={linkedContext}
      onOpenTask={onOpenTask}
      sessionId={sessionId}
      onLinkedContextChange={setLinkedContext}
      // Handoff carries the ACTIVE branch only: `turns` holds every branch of
      // an edited/retried conversation, so deriving a task from it would pull
      // titles, subtasks, links, and deadlines from turns the user abandoned.
      handoff={{ turns: activePath, familiarId: familiar.id ?? null, projectId: projectIdDraft }}
      sessionSettled={!activePendingTurn && Boolean(lastSettledAssistantTurn) && !lastSettledAssistantTurn?.error}
    />
  );

  const chatContextControls = (
    <ComposerContextChips
      projects={projects}
      allowNoProject={false}
      projectValue={resolvedProjectId}
      onProjectChange={setProjectIdDraft}
      familiarId={familiar.id ?? null}
      createProject={createProject}
      createProjectOrThrow={createProjectOrThrow}
      runtime={modelHarness}
      modelValue={composerModelValue}
      modelOptions={composerModelOptions}
      modelInventory={composerModelInventory}
      onPickRuntime={handleSelectRuntime}
      onPickModel={handleSelectModel}
      modelMenuRequest={modelMenuRequest}
      promotableModel={promotableModel}
      onPromoteModelToDefault={onPromoteModelToDefault}
      modelCapabilities={modelCapabilities}
      modelControls={modelControls}
      onModelControlChange={handleModelControlChange}
      modelDisabled={busy}
      projectRoot={activeProjectRoot}
      onOpenUrl={onOpenUrl}
      speed={chatSpeed.speed}
      speedValue={chatSpeed.value}
      onSpeedChange={chatSpeed.choose}
      registerCurrentRoot={setupCandidateRoot ?? undefined}
      onRegisterCurrentRoot={
        setupCandidateRoot ? () => onOpenProjectSetup(setupCandidateRoot) : undefined
      }
      popoverPlacement={composerPopoverPlacement}
      ariaLabel={inlineComposer ? "New chat context" : "Session context"}
      executionRuntime={runtimeHost && runtimeHost !== LOCAL_HOST_ID
        ? `ssh:${runtimeHost}`
        : modelState?.runtime ?? session?.runtime ?? (modelState ? "local" : null)}
    />
  );

  const composerModeTabs = (
    <ComposerModeTabs
      value={composerMode}
      idPrefix={modeTabsId}
      panelId={modePanelId}
      disabled={busy || historyState === "offline" || flowBackedSession}
      disableTask={!activeProjectRoot || Boolean(linkedContext?.task || linkedContext?.tasks?.length) || isOmnigentHostOptionId(runtimeHost)}
      disablePlan={isOmnigentHostOptionId(runtimeHost)}
      onChange={onComposerModeChange}
    />
  );

  // One Tools menu, placed by width (#5954): from tablet width up it sits in
  // the action cluster beside Send, where the context meter sat; phones keep
  // the floating tab and their rest-state geometry unchanged.
  const composerActionsMenu = (
    <ComposerActionsMenu
      attach={{
        onSelect: () => fileInputRef.current?.click(),
        disabled: attachments.length >= MAX_CHAT_ATTACHMENTS,
        hint: keys.mod === "⌘" ? "⌘⇧A" : "Ctrl+Shift+A",
      }}
      skills={{
        onPickSkill: (skill) => {
          // Keep whatever is already typed — it becomes the skill's
          // arguments on send instead of being overwritten.
          const ins = skillComposerInsertion(input, skill);
          onInputChange(ins.text);
          inputRef.current?.focus();
          requestAnimationFrame(() =>
            inputRef.current?.setSelectionRange(ins.caret, ins.caret),
          );
        },
      }}
      context={{
        projects,
        allowNoProject: false,
        projectValue: resolvedProjectId,
        onProjectChange: setProjectIdDraft,
        familiarId: familiar.id ?? null,
        createProject,
        createProjectOrThrow,
        runtime: modelHarness,
        modelValue: composerModelValue,
        modelOptions: composerModelOptions,
        modelInventory: composerModelInventory,
        onPickRuntime: handleSelectRuntime,
        onPickModel: handleSelectModel,
        modelDisabled: busy,
        projectRoot: activeProjectRoot,
        onOpenUrl,
        popoverPlacement: composerPopoverPlacement,
      }}
      linkedWork={{
        linkedContext,
        onOpenTask,
        sessionId,
        onLinkedContextChange: setLinkedContext,
        handoff: { turns: activePath, familiarId: familiar.id ?? null, projectId: projectIdDraft },
        sessionSettled: !activePendingTurn && Boolean(lastSettledAssistantTurn) && !lastSettledAssistantTurn?.error,
      }}
      improve={{
        dictation: dictation.available
          ? {
              listening: dictation.listening,
              toggle: dictation.toggle,
              disabled: busy && !dictation.listening,
            }
          : undefined,
        promptSnippets: {
          onSelect: () => setPromptSnippetsOpen(true),
        },
        enhance: {
          onEnhance: promptEnhance.enhance,
          disabled: busy || !input.trim(),
          loading: promptEnhance.state.phase === "loading",
          unavailableReason: promptEnhance.unavailableReason,
        },
      }}
      response={{
        hostValue: composerHostValue,
        onHostPick: onRuntimeHostChange,
        sections: composerResponseSections,
        onSaveAsTemplate: () => setSaveTemplateSeed(input),
        saveAsTemplateDisabled: !input.trim(),
        indicator:
          composerHostValue !== LOCAL_HOST_ID ||
          unrestrictedActive ||
          effectivePermissionMode !== DEFAULT_PERMISSION_MODE ||
          thinkingEffort !== COMMAND_CONTROL_DEFAULTS.thinkingEffort ||
          responseSpeed !== COMMAND_CONTROL_DEFAULTS.responseSpeed,
      }}
      triggerVariant="tools"
      phoneActions={isMobile ? {
        auto: {
          selected: autoModeSelected,
          running: autoMissionActive,
          disabled: busy && !autoMissionActive,
          onSelect: onToggleMobileAutoMode,
        },
        retry: { disabled: !lastFailedSend || busy, onSelect: onRetryLastSend },
        summarize: { disabled: busy, onSelect: onSummarizeSession },
        call: { disabled: !sessionId, onSelect: () => void openVoiceCall() },
        guidance: { label: guidanceLabel, onSelect: firstUse.openGuide },
      } : undefined}
    />
  );

  return (
    <footer className="cave-composer-dock">
      {historyState === "revalidating" && sessionId ? (
        <div role="status" className="px-1 pb-1 text-[length:var(--text-xs)] text-[var(--text-muted)]">
          Showing the saved copy · updating…
        </div>
      ) : null}
      {historyState === "offline" && sessionId ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-2 text-[length:var(--text-sm)] text-[var(--text-secondary)]"
        >
          <span>Offline copy · Read only. Reconnect before sending or changing this chat.</span>
          <Button variant="ghost" onClick={onRetryHistory}>
            Try live connection
          </Button>
        </div>
      ) : historyDenied ? null : (
        <>
          {unrestrictedActive ? (
            <UnrestrictedBanner familiarName={familiar.display_name} busy={busy} onEnd={onEndUnrestricted} />
          ) : !offlineReadOnly ? (
            <ChatAccessBar
              mode={effectivePermissionMode}
              familiarName={familiar.display_name}
              projectName={accessProject?.name ?? null}
              projectAccess={accessProject?.access ?? null}
              projectPrivateState={accessProject?.privateState === true}
              buildReachNote={buildReach}
              buildAccess={buildAccess}
              planReady={latestPlanReady}
              busy={busy || accessActionBusy}
              accessBusy={accessActionBusy}
              grantUndo={grantUndo}
              onSwitchToBuild={onSwitchToBuild}
              onBuildPlan={onBuildPlan}
              onGrantWrite={grantableProject ? () => void grantChatProjectWrite(false) : undefined}
              onUndoGrant={onUndoGrant}
              onDismissUndo={onDismissGrantUndo}
              onUpdateCoven={onUpdateCoven}
            />
          ) : null}
          {pendingModelOverrideState === undefined && modelState ? (
            <ChatModelReplacedNotice
              key={`${sessionId ?? "new"}:${modelState.replacedModel?.model ?? ""}`}
              state={modelState}
              models={composerModelOptions}
              busy={busy}
              onChangeModel={(from) => onModelMenuRequest({ from })}
              // A chat remembers the model it moved to. A new chat has nothing
              // of its own to save yet, so there this only hides the message.
              onKeep={sessionId ? () => handleSelectModel(modelState.effectiveModel || null) : undefined}
              // The pressed button goes away; a phone would raise its keyboard.
              onClosed={() => { if (!isMobile) inputRef.current?.focus(); }}
            />
          ) : null}
          <ChatSpeedResetNotice
            text={chatSpeed.notice}
            busy={busy}
            onChangeModel={(from) => onModelMenuRequest({ from })}
            onClose={() => {
              chatSpeed.dismissNotice();
              if (!isMobile) inputRef.current?.focus();
            }}
          />
          {setupCandidateRoot && !setupBannerDismissed ? (
            <div
              role="status"
              className="mb-2 flex items-center gap-2 rounded-[var(--radius-control)] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-2 text-[length:var(--text-sm)] text-[var(--text-secondary)]"
            >
              <Icon
                name="ph:folder-plus"
                width={14}
                aria-hidden
                className="shrink-0 text-[var(--text-muted)]"
              />
              <span className="min-w-0 flex-1 truncate" title={setupCandidateRoot}>
                This chat runs in{" "}
                <span className="font-medium text-[var(--text-primary)]">
                  {projectNameForRoot(setupCandidateRoot)}
                </span>
                , which isn’t a registered project.
              </span>
              <Button variant="ghost" onClick={() => onOpenProjectSetup(setupCandidateRoot)}>
                Set up as project…
              </Button>
              <button
                type="button"
                className="focus-ring grid h-5 w-5 shrink-0 place-items-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                aria-label="Dismiss project setup suggestion"
                onClick={onDismissSetupBanner}
              >
                <Icon name="ph:x" width={11} aria-hidden />
              </button>
            </div>
          ) : null}
          <div className="cave-composer-shell">
            {mentionOpen ? (
              <div className={`cave-composer-popover absolute left-0 right-0 ${composerAutocompletePosition} overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] shadow-2xl`}>
                <ul className="max-h-72 overflow-y-auto p-1.5" id={mentionListboxId} role="listbox" aria-label="Workspace files">
                  {mentionMatches.map((file, i) => (
                    <ChatPickerOption
                      key={file}
                      listboxId={mentionListboxId}
                      index={i}
                      active={i === mentionActiveIdx}
                      optionRef={activeMentionOptionRef}
                      onHighlight={onHighlightMention}
                      onSelect={() => selectMention(file)}
                    >
                      <Icon name="ph:file-code" width={15} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
                      <span className="font-mono font-medium text-[var(--text-primary)]">{file.split("/").pop() ?? file}</span>
                      <span className="flex-1 truncate text-[length:var(--text-sm)] text-[var(--text-muted)]">{file}</span>
                    </ChatPickerOption>
                  ))}
                </ul>
                <div className="border-t border-[var(--border-hairline)] px-3 py-1.5 text-[length:var(--text-2xs)] text-[var(--text-muted)]">
                  {keys.up}{keys.down} navigate · {keys.enter} insert · Tab insert · esc cancel
                </div>
              </div>
            ) : null}
            {modelMenuActive && modelOptions ? (
              <div className={`cave-composer-popover absolute left-0 right-0 ${composerAutocompletePosition} overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] shadow-2xl`}>
                <ul className="max-h-72 overflow-y-auto p-1.5" id={slashListboxId} role="listbox" aria-label="Models">
                  {modelOptions.map((m, i) => (
                    <ChatPickerOption
                      key={m.id}
                      listboxId={slashListboxId}
                      index={i}
                      active={i === slashIdx}
                      optionRef={activeSlashOptionRef}
                      onHighlight={onHighlightSlash}
                      onSelect={() => {
                        handleSelectModel(m.id);
                        onAppendSystem(`Model set to ${m.id}.`);
                        onInputChange("");
                        inputRef.current?.focus();
                      }}
                    >
                      <span className="font-medium text-[var(--text-primary)]">{m.label}</span>
                      <span className="flex-1 truncate font-mono text-[length:var(--text-2xs)] text-[var(--text-muted)]">{m.id}</span>
                    </ChatPickerOption>
                  ))}
                </ul>
                <div className="border-t border-[var(--border-hairline)] px-3 py-1.5 text-[length:var(--text-2xs)] text-[var(--text-muted)]">
                  <ModelInventoryFeedback runtime={modelHarness} modelInventory={composerModelInventory} modelCount={composerModelOptions.length} />
                  {keys.up}{keys.down} navigate · {keys.enter} switch · esc cancel
                </div>
              </div>
            ) : skillMenuActive && skillOptions ? (
              <div className={`cave-composer-popover absolute left-0 right-0 ${composerAutocompletePosition} overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] shadow-2xl`}>
                <div className="flex">
                  <ul className="max-h-72 flex-1 min-w-0 overflow-y-auto p-1.5" id={slashListboxId} role="listbox" aria-label="Skills">
                    {skillOptions.map((s, i) => (
                      <ChatPickerOption
                        key={s.id}
                        listboxId={slashListboxId}
                        index={i}
                        active={i === slashIdx}
                        optionRef={activeSlashOptionRef}
                        onHighlight={onHighlightSlash}
                        onSelect={() => onInvokeSkillOption(s)}
                      >
                        {renderSkillOptionContent(s)}
                      </ChatPickerOption>
                    ))}
                  </ul>
                  <SkillDetailPreview skill={skillOptions[slashIdx] ?? skillOptions[0] ?? null} />
                </div>
                <div className="border-t border-[var(--border-hairline)] px-3 py-1.5 text-[length:var(--text-2xs)] text-[var(--text-muted)]">
                  {keys.up}{keys.down} navigate · {keys.enter} run · Tab complete · esc cancel
                </div>
              </div>
            ) : promptMenuActive && promptOptions ? (
              <div className={`cave-composer-popover absolute left-0 right-0 ${composerAutocompletePosition} overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] shadow-2xl`}>
                <ul className="max-h-72 overflow-y-auto p-1.5" id={slashListboxId} role="listbox" aria-label="Prompts">
                  {promptOptions.map((p, i) => (
                    <ChatPickerOption
                      key={p.id}
                      listboxId={slashListboxId}
                      index={i}
                      active={i === slashIdx}
                      optionRef={activeSlashOptionRef}
                      onHighlight={onHighlightSlash}
                      onSelect={() => onInsertPrompt(p)}
                    >
                      <Icon name={promptIconName(p.icon)} width={15} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
                      <span className="font-medium text-[var(--text-primary)]">{p.name}</span>
                      <span className="flex-1 truncate text-[length:var(--text-sm)] text-[var(--text-muted)]">
                        {p.description || p.id}
                      </span>
                    </ChatPickerOption>
                  ))}
                </ul>
                <div className="border-t border-[var(--border-hairline)] px-3 py-1.5 text-[length:var(--text-2xs)] text-[var(--text-muted)]">
                  {keys.up}{keys.down} navigate · {keys.enter} insert · Tab complete · esc cancel
                </div>
              </div>
            ) : slashSuggestions.length > 0 || skillCommandRows.length > 0 ? (
              <div className={`cave-composer-popover absolute left-0 right-0 ${composerAutocompletePosition} overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] shadow-2xl`}>
                <ul className="max-h-72 overflow-y-auto p-1.5" id={slashListboxId} role="listbox" aria-label="Slash commands">
                  {slashSuggestions.length > 0 ? (
                    <li role="presentation" className="px-3 pb-1 pt-1.5 text-[length:var(--text-sm)] font-medium text-[var(--text-muted)]">
                      Commands
                    </li>
                  ) : null}
                  {slashSuggestions.map((cmd, i) => (
                    <ChatPickerOption
                      key={cmd.name}
                      listboxId={slashListboxId}
                      index={i}
                      active={i === slashIdx}
                      optionRef={activeSlashOptionRef}
                      onHighlight={onHighlightSlash}
                      onSelect={() => {
                        onCompleteCommand(cmd.name, Boolean(cmd.argPlaceholder));
                        inputRef.current?.focus();
                      }}
                    >
                      <Icon name="ph:terminal-window" width={15} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
                      <span className="font-mono font-medium text-[var(--text-primary)]">{cmd.name}</span>
                      <span className="flex-1 truncate text-[length:var(--text-sm)] text-[var(--text-muted)]">
                        {cmd.description}
                      </span>
                      {cmd.argPlaceholder ? (
                        <span className="font-mono text-[length:var(--text-2xs)] text-[var(--text-muted)]">
                          {cmd.argPlaceholder}
                        </span>
                      ) : null}
                    </ChatPickerOption>
                  ))}
                  {skillCommandRows.length > 0 ? (
                    <li role="presentation" className="px-3 pb-1 pt-2.5 text-[length:var(--text-sm)] font-medium text-[var(--text-muted)]">
                      Skills
                    </li>
                  ) : null}
                  {skillCommandRows.map((s, i) => (
                    <ChatPickerOption
                      key={`skill-${s.id}`}
                      listboxId={slashListboxId}
                      index={slashSuggestions.length + i}
                      active={slashSuggestions.length + i === slashIdx}
                      optionRef={activeSlashOptionRef}
                      onHighlight={onHighlightSlash}
                      onSelect={() => onInvokeSkillOption(s)}
                    >
                      {renderSkillOptionContent(s)}
                    </ChatPickerOption>
                  ))}
                </ul>
                <div className="border-t border-[var(--border-hairline)] px-3 py-1.5 text-[length:var(--text-2xs)] text-[var(--text-muted)]">
                  {keys.up}{keys.down} navigate · {keys.enter} run · Tab complete · esc cancel
                </div>
              </div>
            ) : null}

            <MobileChatActionStrip
              autoSelected={autoModeSelected}
              autoRunning={autoMissionActive}
              busy={busy}
              canStop={canStop}
              canRetry={Boolean(lastFailedSend)}
              canAttach={attachments.length < MAX_CHAT_ATTACHMENTS}
              hasSession={Boolean(sessionId)}
              onAuto={onToggleMobileAutoMode}
              onRetry={onRetryLastSend}
              onStop={cancelSend}
              onSummarize={onSummarizeSession}
              onAttach={() => fileInputRef.current?.click()}
              onVoice={() => void openVoiceCall()}
            />

            <div
              className="cave-composer-panel"
              data-access-mode={planSelected ? "read" : unrestrictedActive ? "unrestricted" : effectivePermissionMode}
              onBlur={(event) => {
                const dock = event.currentTarget.closest(".cave-composer-dock") ?? event.currentTarget;
                const next = event.relatedTarget as Node | null;
                // A chip's menu portals to <body> (#5958): keyboard focus
                // moving into its rows is still the composer being used, so
                // the phone's rest state must not hide the chip it hangs from.
                if (next instanceof Element && next.closest(".ui-popover-portal")) return;
                if (!dock.contains(next)) restComposerAfterPress(dock);
              }}
            >
              <div className="cave-composer-edge-actions">
                {composerOnEdge ? composerActionsMenu : null}
                {composerOnEdge && composerModeTabs}
                {linkedContext?.task && onOpenTask ? (
                  <button
                    type="button"
                    className="cave-composer-task-tab focus-ring"
                    onClick={() => onOpenTask(linkedContext.task!.id)}
                    title={`Open task: ${linkedContext.task.title}`}
                    aria-label={`Open linked task: ${linkedContext.task.title}`}
                  >
                    <Icon name="ph:kanban" width={12} aria-hidden />
                    <span>Task</span>
                  </button>
                ) : null}
              </div>
              <ComposerAttachmentFeedback
                notice={[restoreNotice, mentionNotice, attachmentNotice].filter(Boolean).join(" ") || null}
                label={restoreNotice || mentionNotice ? "Message notice" : undefined}
                reading={attachmentsReading}
                checking={mentionsPending}
                onDismiss={() => {
                  onDismissAttachmentNotice();
                  onClearDraftNotices();
                  // Return focus after the notice is removed. The mounted composer
                  // remains the primary destination while reading earlier output.
                  requestAnimationFrame(() => {
                    (inputRef.current ?? latestResponseControlRef.current)?.focus();
                  });
                }}
              />
              {attachments.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 border-b border-[var(--border-hairline)]/70 px-3 py-2">
                  {attachments.map((attachment) => (
                    <span
                      key={attachment.id}
                      className="inline-flex max-w-56 items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-base)]/50 px-2 py-1 text-[length:var(--text-xs)] text-[var(--text-secondary)]"
                    >
                      {/* Staged images preview as themselves — a filename chip
                          gave no way to tell which screenshot you picked. */}
                      <AttachmentThumb attachment={attachment} />
                      <span className="truncate">{attachment.name}</span>
                      <span className="shrink-0 text-[var(--text-muted)]">{formatAttachmentBytes(attachment.size)}</span>
                      <button
                        type="button"
                        onClick={() => {
                          onRemoveAttachment(attachment.id);
                          announce(`Removed ${attachment.name}.`);
                          inputRef.current?.focus();
                        }}
                        className="composer-attachment-remove focus-ring grid h-4 w-4 shrink-0 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        title={`Remove ${attachment.name}`}
                        aria-label={`Remove ${attachment.name}`}
                      >
                        <Icon name="ph:x-bold" width={9} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
              {replyTarget ? (
                <div className="cave-composer-reply flex items-center gap-2 border-b border-[var(--border-hairline)]/70 bg-[var(--bg-raised)] px-3 py-1.5">
                  <Icon name="ph:arrow-bend-up-left" width={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
                  <span className="flex min-w-0 flex-1 items-baseline gap-1.5 text-[length:var(--text-xs)]">
                    <span className="shrink-0 font-medium text-[var(--text-secondary)]">Replying to {replyTarget.author}</span>
                    <span className="truncate text-[var(--text-muted)]">{replyTarget.snippet}</span>
                  </span>
                  <button
                    type="button"
                    onClick={onCancelReply}
                    className="focus-ring grid h-4 w-4 shrink-0 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-base)] hover:text-[var(--text-primary)]"
                    title="Cancel reply"
                    aria-label="Cancel reply"
                  >
                    <Icon name="ph:x-bold" width={9} aria-hidden />
                  </button>
                </div>
              ) : null}
              {legacyDraft && !input ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onInputChange(legacyDraft);
                    writeComposerDraft(composerDraftKey, "");
                    onClearLegacyDraft();
                    announce("Previous draft restored to this chat.");
                    inputRef.current?.focus();
                  }}
                >
                  Restore previous draft
                </Button>
              ) : null}
              {retiredRailDraftKey && !input && readComposerDraft(retiredRailDraftKey) ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const draft = readComposerDraft(retiredRailDraftKey);
                    if (!draft || input || readComposerDraft(scopedDraftKey)) return;
                    writeComposerDraft(scopedDraftKey, draft);
                    onInputChange(draft);
                    if (readComposerDraft(scopedDraftKey) === draft) {
                      writeComposerDraft(retiredRailDraftKey, "");
                    }
                    announce("Chat panel draft restored.");
                    inputRef.current?.focus();
                  }}
                >
                  Restore Chat panel draft
                </Button>
              ) : null}
              {canRestoreHomeDraft && !input && !legacyDraft ? (
                <Button variant="ghost" size="sm" onClick={onRestoreHomeDraft}>
                  Restore previous workspace draft
                </Button>
              ) : null}
              <div className="cave-composer-input-wrap" role="tabpanel" id={modePanelId} aria-labelledby={`${modeTabsId}-tab-${composerMode}`}>
                <ComposerMarkdownLayer
                  value={input}
                  textareaRef={inputRef}
                  onDecoratedChange={onComposerDecoratedChange}
                />
                <textarea
                  ref={inputRef}
                  onFocus={engageComposer}
                  value={input}
                  onChange={(e) => {
                    onInputChange(e.target.value);
                    onSyncComposerCaret(e);
                  }}
                  onKeyDown={onComposerKey}
                  onKeyUp={onSyncComposerCaret}
                  onClick={onSyncComposerCaret}
                  onSelect={onSyncComposerCaret}
                  onPaste={onPaste}
                  placeholder={
                    replySettling
                      ? "Saving the failed reply…"
                      : busy
                      ? "Streaming… (send to queue · esc to cancel)"
                      : composerMode !== "chat" ? placeholderFor(composerMode, familiar.display_name)
                      : recommendedNextPath
                        ? recommendedNextPath.prompt
                        : `Message ${familiar.display_name}…`
                  }
                  rows={1}
                  inputMode="text"
                  enterKeyHint="send"
                  className={`cave-composer-input w-full resize-none bg-transparent px-4 pt-3 pb-2 leading-6 text-[var(--text-primary)] outline-none placeholder:text-[color-mix(in_oklch,var(--foreground)_45%,transparent)] md:text-sm${composerDecorated ? " cave-composer-input--md" : ""}`}
                  aria-label="Message"
                  aria-autocomplete="list"
                  aria-haspopup="listbox"
                  aria-expanded={menuOpen}
                  aria-controls={menuOpen ? slashListboxId : undefined}
                  aria-activedescendant={
                    menuOpen ? `${slashListboxId}-opt-${slashIdx}` : undefined
                  }
                  {...mentionAriaOverrides}
                />
              </div>
              {/* Enhance status strip (shared): streaming preview, apply/dismiss
                  for late arrivals, one-tap revert after an in-place apply. */}
              <EnhanceStrip
                state={promptEnhance.state}
                onApply={promptEnhance.apply}
                onDismiss={promptEnhance.dismiss}
                onRevert={promptEnhance.revert}
                onCancel={promptEnhance.cancel}
                onRetry={promptEnhance.retry}
                onFocusComposer={() => inputRef.current?.focus()}
              />
              {queuedMessages.length > 0 ? (
                <div className="cave-composer-queue" role="group" aria-label="Queued messages">
                  {queuedMessages.map((message) => (
                    <div key={message.id} className="cave-composer-queue__chip" title={message.text}>
                      <button
                        type="button"
                        className="cave-composer-queue__steer focus-ring"
                        onClick={() => steerQueuedMessage(message.id)}
                        aria-label={busy ? "Send queued message next" : "Send queued message"}
                        title={busy ? "Send this queued message next" : "Send queued message"}
                      >
                        <Icon name="ph:clock" width={12} aria-hidden />
                        <span className="cave-composer-queue__text">
                          {message.text.trim() || `${message.attachments.length} file${message.attachments.length === 1 ? "" : "s"}`}
                        </span>
                        {message.attachments.length > 0 && message.text.trim() ? (
                          <span className="cave-composer-queue__count">📎{message.attachments.length}</span>
                        ) : null}
                      </button>
                      <button
                        type="button"
                        className="cave-composer-queue__remove focus-ring"
                        onClick={() => removeQueuedMessage(message.id)}
                        aria-label="Remove queued message"
                        title="Remove from queue"
                      >
                        <Icon name="ph:x" width={12} aria-hidden />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
              {dictation.listening ? (
                <div className="hc-dictation-caption">
                  {dictation.partial || "Listening…"}
                </div>
              ) : null}
              <div className="cave-composer-controls">
                <div className="cave-composer-control-row">
                  <div className="cave-composer-utility-row">
                    {composerOnEdge ? (
                      <ComposerContextMeter usage={lastSettledAssistantTurn?.usage} model={contextRowModel ?? undefined} />
                    ) : composerActionsMenu}
                    {!composerOnEdge && composerModeTabs}
                  </div>
                  <div className="cave-composer-submit-row">
                    {!isMobile && sessionId && !flowBackedSession && composerMode === "chat" ? (
                      <ChatSendLater
                        key={sessionId}
                        sessionId={sessionId}
                        captureMessage={() => {
                          if (historyState !== "loaded" || !projectLaunchReady || attachmentsReading || mentionsPending) throw new Error("Load this chat and finish preparing attachments before scheduling.");
                          if (isOmnigentHostOptionId(runtimeHost)) throw new Error("Choose a chat host before scheduling a reply.");
                          if (!input.trim() && !attachments.length) return null;
                          if (input.trim().startsWith("/")) throw new Error("Send commands directly. Only replies can be scheduled.");
                          const parent = pendingBranchParent !== undefined ? pendingBranchParent : activeLeafId || null;
                          return {
                            familiarId: familiar.id, sessionId,
                            prompt: buildQuotedPrompt(replyTarget, input.trim()),
                            projectRoot: requestProjectRoot ?? undefined,
                            attachments: stripPreviewOnlyAttachmentFieldsKeepingImages(attachments.map(({ id: _id, ...attachment }) => attachment)),
                            modelControls: sendSpeedControls(modelControls, chatSpeed.value, modelHarness), permissionMode: effectivePermissionMode,
                            ...(runtimeHost ? { runtimeHost } : {}),
                            ...(modelState?.source === "runtime-default" && !modelState.effectiveModel
                              ? { modelOverride: "", modelOverrideScope: "next-message" as const }
                              : modelState?.effectiveModel && modelState.effectiveModel !== "unknown"
                                ? { modelOverride: modelState.effectiveModel, modelOverrideScope: "next-message" as const } : {}),
                            mentionedFiles: mentionedFiles.filter(p => input.includes(`@${p}`)).slice(0, MAX_FILE_MENTIONS),
                            mentionedFilesRoot: mentionRoot ?? undefined,
                            parentTurnId: parent === null ? null : turnsRef.current.find(turn => turn.id === parent)?.persistedTurnId ?? parent,
                          };
                        }}
                        onScheduled={(scheduled) => {
                          if (buildQuotedPrompt(replyTarget, input.trim()) !== scheduled.prompt ||
                              JSON.stringify(stripPreviewOnlyAttachmentFieldsKeepingImages(attachments.map(({ id: _id, ...attachment }) => attachment))) !== JSON.stringify(scheduled.attachments)) return;
                          onClearScheduledSendState();
                        }}
                      />
                    ) : null}

                    {busy && (input.trim() || attachments.length > 0) ? (
                      <ComposerSubmitButton
                        onClick={() => void send()}
                        disabled={attachmentsReading || mentionsPending}
                        title="Queue message"
                        aria-label="Queue message"
                      />
                    ) : null}
                    {busy && !replySettling ? (
                      <CovenButton
                        type="button"
                        variant="destructive"
                        className="cave-composer-stop"
                        onClick={cancelSend}
                        disabled={!canStop}
                        title="Stop response (esc)"
                        aria-label="Cancel response"
                        aria-keyshortcuts="Escape"
                      >
                        esc · stop
                      </CovenButton>
                    ) : null}
                    <EnhanceControl
                      state={promptEnhance.state}
                      onEnhance={promptEnhance.enhance}
                      onCancel={promptEnhance.cancel}
                      disabled={busy || !input.trim()}
                      unavailableReason={promptEnhance.unavailableReason}
                    />
                    <button
                      type="button"
                      className="cave-composer-footer-action focus-ring"
                      onClick={() => void openVoiceCall()}
                      disabled={!projectLaunchReady || voiceCallPending || (busy && !sessionId)}
                      title="Voice call"
                      aria-label="Voice call"
                    >
                      <Icon name="ph:microphone" width="var(--icon-md)" aria-hidden />
                    </button>
                    {!busy ? (
                      <ComposerSubmitButton
                        onClick={() => void send()}
                        disabled={attachmentsReading || mentionsPending || !projectLaunchReady || (!input.trim() && attachments.length === 0)}
                        title={`${planSelected ? "Draft plan" : "Send message"} (${keys.enter})`}
                        aria-label={planSelected ? "Draft plan" : "Send message"}
                        showLabel={firstUse.payload?.state.version === 2 && !sessionId && turns.length === 0}
                      />
                    ) : null}
                  </div>
                </div>
              </div>
              {/* Footer band — carries linked work and the context controls.
                  They used to ride here for new chats ONLY, with active chats
                  showing them in the session header; the header is a title and
                  the verbs that act on the conversation now (cave-zfmqm), so
                  this is their one home. That is also where they belong: you
                  pick a project or a model at the moment you are composing, not
                  while reading back a transcript.

                  Gating this on `inlineComposer` again would silently strand an
                  active chat with no way to change either. */}
              <div className="cave-composer-footer-band">
                {!offlineReadOnly ? (
                  <div className="cave-composer-footer-band__cluster">
                    {chatContextControls}
                    {!composerOnEdge ? (
                      <ComposerContextMeter usage={lastSettledAssistantTurn?.usage} model={contextRowModel ?? undefined} />
                    ) : null}
                  </div>
                ) : null}
                {linkedContextRow}
              </div>
            </div>
          </div>
        </>
      )}
    </footer>
  );
}
