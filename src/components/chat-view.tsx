"use client";

import "@/styles/empty-workspace.css";
import { Switch } from "@opencoven/ui/components/ui/switch";
import { useShowThinking } from "@/lib/reasoning-visibility";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { createProjectsRetryCarry, type ProjectsRetryRoute } from "@/lib/chat-projects-retry";
import { runAutoReflectionIfMissing } from "@/lib/auto-thread-reflection";
import { useFirstUse } from "@/components/first-use-provider";

import { mergeReasoningBlock, normalizeReasoningBlock, normalizeReasoningBlocks } from "@/lib/chat-reasoning-blocks";
import { ResponseRunDetails } from "@/components/response-run-details";
import { normalizeToolActivity } from "@/lib/chat-activity";
import { isToolActive, mergeToolObservation, normalizeToolStatus, settleToolObservations, toolProgressStatus, toolStatusCounts, toolStatusLabel, type ToolStatus } from "@/lib/chat-tool-state";
import "@/styles/cave-chat.css";
import "@/styles/cave-md.css";
import "@/styles/cave-composer.css";
import { ModelInventoryFeedback } from "@/components/model-inventory-feedback";

import { createContext, forwardRef, Fragment, memo, useCallback, useContext, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import dynamic from "next/dynamic";
import type { Familiar, SessionOrigin, SessionRow } from "@/lib/types";
import type { FeedbackContext } from "@/lib/message-feedback";
import { matchesStopPhrase, readStopPhrase } from "@/lib/stop-phrase";
import { extractLinks } from "@/lib/link-extractor";
import { createResearchMission } from "@/lib/research-mission-client";
import {
  buildResearchChatRunInput,
  formatResearchRunStarted,
} from "@/lib/research-chat-command";
import { researchRunBootstrapSnapshot } from "@/lib/research-run-surface";
import { ResearchRunInlineCard } from "@/components/research-run-surface";
import { LINK_CATEGORY_META, type LinkCategory } from "@/lib/link-organizer";
import { RichText } from "@/components/rich-text";
import {
  CodeReadingContext,
  FileLinkResolverContext,
  MessageBubble,
  ProgressiveMarkdownBlock,
  SyntaxBlock,
  type CodeReading,
  type MessageBubbleSegment,
} from "@/components/message-bubble";
// Lazy so the inspector's markup AND its stylesheet code-split out of the home
// first load (#3264) — nobody pays ~15 KB of CSS for a panel they have not
// opened. `ssr: false` is honest about it: the panel only ever exists after a
// click, so there is nothing to prerender.
const CodeReadingInspector = dynamic(
  () => import("@/components/code-reading-inspector").then((m) => m.CodeReadingInspector),
  { ssr: false },
);
const HarnessAuthTerminal = dynamic(
  () => import("@/components/harness-auth-terminal").then((m) => m.HarnessAuthTerminal),
  { ssr: false },
);
import type { CodeReadingTarget } from "@/components/code-reading-inspector";
import type { InspectorPin } from "@/lib/code-reading";
import {
  DEFAULT_CODE_READING_PIN,
  readCodeReadingPin,
  writeCodeReadingPin,
} from "@/lib/code-reading-pref";
import { resolveFileRefTarget, type FileRef } from "@/lib/file-ref";
import { ComposerMarkdownLayer } from "@/components/composer-markdown-layer";
import { ChatArtifactViewer } from "@/components/chat-artifact-viewer";
import { ChatSessionContextRow } from "@/components/chat-session-context-row";
import { ChatActivityMap } from "@/components/chat-run-rail";
import { buildSketchPrompt, extractArtifactBlocks, titleFromPrompt } from "@/lib/canvas-artifacts";
import { buildDiagramGuidePrompt, DIAGRAM_COMMAND_START } from "@/lib/diagram-command";
import { readCelebrationsEnabled } from "@/lib/celebrations-pref";
import { SETTLE_MIN_RUN_MS, shouldFlare } from "@/lib/flare-cooldown";
import { groupConsecutiveTools, segmentTurn } from "@/lib/turn-segments";
import { formatBatchDuration, toolActivitySummary, toolBatches, turnSkills, type ToolBatch } from "@/lib/chat-tool-batches";
import { ChatToolRunDisclosure } from "@/components/chat-tool-run-disclosure";
import {
  CHAT_FOCUS_PROJECT_EVENT,
  CHAT_OPEN_COVEN_EVENT,
  CHAT_OPEN_PROJECTS_EVENT,
  markCovenGroupPending,
  markCovenTabPending,
  markProjectFocusPending,
  markProjectsTabPending,
} from "@/lib/chat-tab-events";
import { addableFamiliars, promoteSessionToCoven } from "@/lib/coven-promotion";
import {
  FAMILIAR_DRAG_END,
  FAMILIAR_DRAG_START,
  canDropFamiliar,
  readFamiliarDrag,
  type FamiliarDragDetail,
} from "@/lib/familiar-drag";
import { loadGroups, saveGroups } from "@/lib/group-chat";
import { isLiveSnapshotActive } from "@/lib/live-chat-snapshot";
import { createChatStreamAccessGuard, invalidateChatAccess, subscribeChatAccessInvalidation } from "@/lib/chat-access-invalidation";
import {
  accessRefusalActions,
  BUILD_PLAN_PROMPT,
  GrantChangeError,
  grantProjectAccess,
  isAccessRefusalCode,
  parseChatBuildAccess,
  planReadyFromTools,
  readChatAccessOverride,
  undoProjectGrant,
  writeChatAccessOverride,
  type AccessFixAction,
  type AccessRefusalCode,
  type ChatBuildAccess,
  type ChatGrantUndo,
} from "@/lib/chat-access-escape";
import { AccessFixActions, ChatAccessBar } from "@/components/chat-access-bar";
import { invalidateConversation } from "@/lib/conversation-cache";
import { useToolOutput } from "@/lib/use-tool-output";
import { deleteOfflineCacheEntry } from "@/lib/offline-cache";
import { publishBoardChanged } from "@/lib/board-cache-events";
import {
  advanceLiveChatGeneration,
  clearLiveChatGeneration,
  clearLiveChatGenerationAliases,
  publishLiveChatGenerationMetadata,
  readLiveChatGeneration,
  reconcileLiveChatGenerationSession,
  recordLiveChatGeneration,
  forgetFailedSendModel,
  retryTurnModelRequest,
  stageLiveChatGenerationMetadata,
  subscribeLiveChatGeneration,
  type ChatTurnLifecycle,
  type LiveChatGenerationMetadata,
  type LiveChatGenerationSnapshot,
  type ProgressEvent,
  type ToolEvent,
  type Turn,
} from "@/lib/chat-turn-state";
import { groupTranscriptTurns, type TranscriptGroup } from "@/lib/chat-transcript-groups";
import { startChatHistoryLoad, type ChatHistoryState } from "@/lib/chat/history-load";
import { chatHistorySources } from "@/lib/chat/history-sources";
import {
  chatTranscriptWindow,
  chatTranscriptWindowForTurn,
  pageChatTranscriptWindow,
} from "@/lib/chat-transcript-window";
import { generateChatTitle } from "@/lib/chat-title-generation";
import { defaultChatTitleForSession } from "@/lib/cave-chat-titles";
import { chatTurnGapLabel } from "@/lib/chat-turn-gap";
import {
  chatFoldAriaLabel,
  chatFoldFadedGroupIndexes,
  chatFoldLabel,
  chatTranscriptFold,
} from "@/lib/chat-transcript-fold";
import { bindChatAccess, chooseChatAccess, readChatAccess, subscribeChatAccess, readChatComposerPrefs, writeChatComposerPrefs } from "@/lib/chat-composer-prefs";
import { shouldShowDockedComposer } from "@/lib/chat-composer-visibility";
import { isFlowSession, useFlowDiscussion } from "@/lib/flow-discussion";
import { newSessionDefaultsMatch } from "@/lib/chat-new-session-defaults";
import { defaultFamiliarProject } from "@/lib/cave-projects-types";
import { useFamiliarProjectPreferences } from "@/lib/use-familiar-project-preferences";
import { CHAT_REPLY_COMPLETED_EVENT } from "@/lib/setup-events";
import { stampFirstReplyOnce } from "@/lib/first-run-stamps";
import { buildQuotedPrompt, buildReplySnippet, type ReplyTarget } from "@/lib/chat-reply";
import {
  applyChatPromptEnhancement,
  prepareChatPromptEnhancement,
} from "@/lib/chat-prompt-enhance";
import { canonicalize, formatHelp, splitSlashCommandPrompt } from "@/lib/slash-commands";
import { Icon } from "@/lib/icon";
import { useSurfacePreference } from "@/lib/surface-preferences";
import { surfacePreferenceSpecs } from "@/lib/surface-preference-specs";
import {
  CHAT_VIEW_HANDOFF_SCOPE,
  claimInitialPromptHandoff,
  initialPromptHandoffClaimed,
} from "@/lib/initial-prompt-handoff";
import { useCopy } from "@/lib/use-copy";
import { authRecoveryHarness, parseHarnessFailure, parseHarnessAuthFailure, type HarnessAuthFailure } from "@/lib/harness-failure";
import { isLocalCodexRefusalCode, type LocalCodexRefusalCode } from "@/lib/local-codex";
import { ComposerModelPopover, runtimeModelLabel } from "@/components/composer-runtime-chip";
import type { ComposerModelInventory } from "@/components/model-inventory-feedback";
import type { RuntimeModelOption } from "@/lib/runtime-models";
import { HarnessFixActions } from "@/components/harness-fix-actions";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";
import { useIsMobile, useVisualViewport } from "@/lib/use-viewport";
import { ChatPhoneCodeRailToggle, ChatPhoneThreadsToggle } from "@/components/chat-phone-header-controls";
import { ChatFindBand } from "@/components/chat-find-band";
import { FamiliarIcon } from "@/components/familiar-icon";
import { ChatEmptyState } from "@/components/chat-empty-state";
import { ChatNewDashboard } from "@/components/chat-new-dashboard";
import { ArchiveChatButton, ChatTitleEditable, SessionOverflowMenu, VoiceCallButton } from "@/components/chat-session-header";
import { runtimeDisplayName } from "@/components/runtime-logo";
import { Popover, PopoverBody } from "@/components/ui/popover";
import { ChatSendLater } from "@/components/chat-send-later";
import { useSetupOpener } from "@/components/onboarding-local-setup-host";
import { useAnnouncer } from "@/components/ui/live-region";
import { useToolMilestones } from "@/lib/use-tool-milestones";
import { StreamingTurnResponse } from "@/components/streaming-turn-response";
import { FamiliarInlineCard } from "@/components/familiar-inline-card";
import { ArtifactComments } from "@/components/artifact-comments";
import { SkillDetailPreview } from "@/components/skill-detail-preview";
import { ChatArchiveNudge } from "@/components/chat-archive-nudge";
import type { SessionRemovalReason } from "@/lib/chat-session-removal";
import {
  isChatArchiveNudgeDismissed,
  markChatArchiveNudgeDismissed,
  shouldShowChatArchiveNudge,
} from "@/lib/chat-archive-nudge";
import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import type { Card } from "@/lib/cave-board-types";
import {
  cancelSystemBrowserUrlWindow,
  openExternalUrl,
  openSystemBrowserUrl,
  reserveSystemBrowserUrlWindow,
} from "@/lib/open-external";
import { githubIcon, githubLabel, repoName } from "@/components/composer-linked-work-actions";
import { LinkedContextRow } from "@/components/composer-linked-work-actions";
import { ComposerContextChips } from "@/components/composer-context-pill";
import {
  cleanImageDataUrl,
  MAX_CHAT_ATTACHMENTS,
  stripPreviewOnlyAttachmentFieldsKeepingImages,
  type ChatAttachment,
} from "@/lib/chat-attachments";
import {
  FILE_MENTION_RESULT_LIMIT,
  fileMentionToken,
  filterFileMentions,
  MAX_FILE_MENTIONS,
} from "@/lib/file-mention";
import { Modal } from "@/components/ui/modal";
import { IconButton } from "@/components/ui/icon-button";
import { Button } from "@/components/ui/button";
import { LOCAL_HOST_ID, parseConversationRuntime } from "@/lib/chat-hosts";
import { isOmnigentHostOptionId } from "@/lib/omnigent/ids";
import { startOmnigentRunFromBrowser } from "@/lib/omnigent/browser-run";
import type { ComposerOptionSection } from "@/components/composer-options-menu";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { ComposerSubmitButton } from "@/components/composer-submit-button";
import { ComposerModeTabs } from "@/components/composer-mode-tabs";
import { planningPrompt, placeholderFor } from "@/components/home/home-destinations";
import { ComposerActionsMenu } from "@/components/composer-actions-menu";
import { ThinkingIndicator } from "@/components/ui/thinking-indicator";
import { DebugPane } from "@/components/debug-pane";
import { isRuntimeDefaultModelArg, resolveModelArg, formatModelList } from "@/lib/slash-model";
import {
  resolveSkillInvocation,
  formatSkillList,
  buildSkillPrompt,
  skillCarryOverText,
  skillComposerInsertion,
  type SkillOption,
} from "@/lib/slash-skill";
import {
  resolvePromptArg,
  formatPromptList,
  promptInsertion,
  type PromptOption,
} from "@/lib/slash-prompt";
import { PromptSnippetsModal, promptIconName } from "@/components/prompt-snippets-modal";
import {
  modelForRuntimeSwitch,
} from "@/lib/runtime-models";
import { createModelSelectionMutationQueue } from "@/lib/model-selection-mutation-queue";
import { canonicalHarnessId } from "@/lib/harness-adapters";
import { HarnessAuthVaultButton } from "@/components/harness-auth-vault-button";
import { inventoryProvenanceLabel, useRuntimeModelInventory } from "@/lib/use-runtime-model-options";
import { clearChatDebugState, consumePendingDebugOpen, publishChatDebugState } from "@/lib/chat-debug-store";
import VoicePill from "./ui/VoicePill";
import { DictationStrands } from "./voice-strands";
import { VoiceCallOverlay } from "./voice-call-overlay";
import {
  discardVoiceSessionIfEmpty,
  startVoiceConversation,
  voiceChatStartErrorMessage,
} from "@/lib/voice/start-voice-chat";
import { useDictation } from "@/lib/voice/use-dictation";
import { ThreadSignalCard } from "@/components/thread-signal-card";
import { UserChatAvatar } from "@/components/user-chat-avatar";
import { readUserProfileSnapshot, useUserProfile, userDisplayName } from "@/lib/user-profile";
import { usageBreakdown, usageSummary, type TurnUsage } from "@/lib/usage-format";
import {
  chatUsagePlanTooltip,
  formatChatUsagePlanSummary,
  type ChatUsagePlanSnapshot,
} from "@/lib/chat-usage-plan";
import { formatChatRecency, formatTimestamp, useDateTimePrefs } from "@/lib/datetime-format";
import { computeContextMeter } from "@/lib/context-meter";
import {
  formatRuntime,
  responseMetadataModel,
  responseMetadataIdentity,
  runtimeIdentityGaps,
  type ChatResponseMetadata,
} from "@/lib/chat-response-metadata";
import type { StreamEvent, ToolOffsetCorrection } from "@/lib/stream-events";
import { rebaseToolTextOffsets } from "@/lib/tool-offset-correction";
import { ChatApproveCard, type ApproveSubmissionResult } from "@/components/chat-approve-card";
import { approveRequestKey, protectApproveMarkers, sliceApproveBlocks } from "@/lib/approve-blocks";
import { ProposalReviewCard } from "@/components/proposal-review-card";
import { proposalReviewKey, sliceProposalReviewBlocks } from "@/lib/proposal-review-blocks";
import { sliceGitHubBlocks, unfurlUserMessage, descriptorUrl } from "@/lib/github-blocks";
import { imageCarouselKey, sliceImageBlocks } from "@/lib/image-blocks";
import { slicePreviewBlocks } from "@/lib/preview-blocks";
import { parseSkillInvocation } from "@/lib/skill-blocks";
import {
  chatTurnVisibleText,
  extractChatRenderedText,
} from "@/lib/chat-rendered-text";
import { shouldUseEmptySuccessfulFallback } from "@/lib/chat-assistant-output";
import { verificationEvidenceFromTools } from "@/lib/chat-tool-verification";
import { createStreamingTurnViewModel } from "@/lib/streaming-turn-view-model";
import { useStreamingPresentationSource } from "@/lib/use-streaming-presentation-source";
import { copyText } from "@/lib/clipboard";
import { projectUiBlocksToReadable } from "@/lib/ui-block-readable";
import { sliceSpecBlocks } from "@/lib/spec-blocks";
import {
  AUTO_BRIEFED_KEY,
  AUTO_MISSION_CHANGED_EVENT,
  autoMissionStatusDraft,
  cancelAutoMission,
  clearAutoMission,
  isAutoMissionArmed,
  isAutoModeDraft,
  readAutoMission,
  reconcileAutoMissionOnSessionChange,
  toggleAutoModeDraft,
  writeAutoMission,
  type AutoMissionRecord,
} from "@/lib/auto-mission-state";
import { buildAutoModeDirective } from "@/lib/auto-mode-directive";
import {
  APPROVE_MISSION_MESSAGE,
  DENY_MISSION_MESSAGE,
  isAutoApprovalPending,
} from "@/lib/auto-mission-approval";
import {
  emitChatAttentionClear,
  emitChatAttentionSettlement,
} from "@/lib/chat-attention-events";
import {
  createAdoptedAttentionSettlementRegistry,
  createChatAttentionAdoptionTracker,
  createChatAttentionSettlementTracker,
  createExternallySettledGenerationRegistry,
} from "@/lib/chat-attention-lifecycle";
import {
  chatAttentionProjectionScopeKey,
} from "@/lib/chat-attention-projection";
import { GitHubCard } from "@/components/github-card";
import { ImageCarousel } from "@/components/image-carousel";
import { ChatSpecCard } from "@/components/chat-spec-card";
import { ChatFileReader, type ChatFileReaderTarget } from "@/components/chat-file-reader";
import { joinProjectPath } from "@/components/message-dom-wiring";
import { ChatPreviewCard } from "@/components/chat-preview-card";
import { UiBlockHostContext, UiBlockStateScope, splitSegmentsForUiBlocks, type UiBlockHost } from "@/components/chat-ui-block";
import { GitHubActionCard } from "@/components/github-action-card";
import { SkillStageCard } from "@/components/skill-stage-card";
import { SkillRunSummary } from "@/components/skill-run-activity";
import { AutoStatusCard } from "@/components/auto-status-card";
import { SessionStatusPill } from "@/components/ui/session-status-pill";
import { chatSessionStateFromLifecycle } from "@/lib/chat-session-status";
import { AutoModeFeedbackModal } from "@/components/auto-mode-feedback-modal";
import {
  NO_PROJECT_ID,
  chatProjectById,
  projectIdForRoot,
  resolveChatProjectSelection,
} from "@/lib/chat-projects";
import { addChatProject, projectNameForRoot } from "@/lib/chat-add-project";
import { projectAccessLabel } from "@/lib/project-access-levels";
import {
  COMMAND_CONTROL_DEFAULTS,
  DEFAULT_PERMISSION_MODE,
  normalizeCommandControls,
  type CommandPermissionMode,
  type CommandResponseSpeed,
  type CommandThinkingEffort,
  type InitialCommandControls,
} from "@/lib/command-controls";
import {
  cleanModelControlValues,
  type ModelControlCapability,
  type ModelControlFamily,
  type ModelControlValues,
} from "@/lib/model-control-capabilities";
import { useProjects } from "@/lib/use-projects";
import { confirmFolderInPlaceMessage, refusedUnconfirmedProjectId } from "@/lib/project-folder-refusal";
import { canAutofocusElement } from "@/lib/use-focus-trap";
import { useAutogrowTextarea } from "@/lib/use-autogrow-textarea";
import { handlePlaceholderTab } from "@/lib/prompt-placeholders";
import { recordPromptRecent } from "@/lib/prompt-prefs";
import { SaveTemplateModal } from "@/components/save-template-modal";
import { LEGACY_HOME_DRAFT_KEY, chatComposerDraftKey, initialComposerDraftDecision, readComposerDraft, useComposerDraft, writeComposerDraft } from "@/lib/use-composer-draft";
import { useAddProjectFlow } from "@/components/project-picker";
import { ProjectRootWorkspaceNotice } from "@/components/project-root-workspace-notice";
import { projectSetupCandidateRoot, projectSetupDismissKey } from "@/lib/project-setup-offer";
import { ProjectSetupModal } from "@/components/project-setup-modal";
import { toolArgDetail, toolArgSummary } from "@/lib/tool-arg-summary";
import { toolVisual } from "@/lib/tool-visual";
import { toolReadableFields, prettyToolOutput, type ReadableField } from "@/lib/tool-readable";
import { ChatReasoningDisclosure } from "./chat-reasoning-disclosure";
import { ChatTurnTimeline } from "./chat-turn-timeline";
import { chatActivityTimeline } from "@/lib/chat-activity-timeline";
import { partitionStreamingMarkdown } from "@/lib/streaming-markdown-blocks";
import { StreamingMarkdownBlocks } from "./streaming-markdown-blocks";
import { ChatThreadSpine } from "@/components/chat-thread-instruments";
import { purgeRetiredChatPreferences } from "@/lib/retired-chat-preferences";
import { toolInputAsDiff, toolTargetFile, toolTargetPath } from "@/lib/tool-input-diff";
import { diffStat } from "@/lib/tool-edit-stat";
import { findTranscriptHits } from "@/lib/transcript-find";
import { isSyntheticLocalModel, type ChatModelState } from "@/lib/chat-model-state";
import { useComposerHistory } from "@/lib/use-composer-history";
import { useAttachmentStaging } from "@/lib/use-attachment-staging";
import { ComposerAttachmentFeedback } from "@/components/composer-attachment-feedback";
import { useInlineSlashMenus } from "@/lib/use-inline-slash-menus";
import { resolveActivePath, buildSiblingIndex, childLeaf } from "@/lib/conversation-tree";
import { createChunkCoalescer } from "@/lib/chunk-coalescer";
import {
  createCanonicalResponseBuffer,
  type CanonicalResponseBuffer,
} from "@/lib/canonical-response-buffer";
import { consumeChatSse } from "@/lib/chat-sse";
import {
  EMPTY_CHAT_STREAM_CLIENT_HEALTH,
  chatStreamHealthReducer,
  type ChatStreamClientHealth,
  type ChatStreamHealthAction,
} from "@/lib/chat-stream-health";
import {
  buildReflectTranscript,
  buildThreadReflectPrompt,
  advanceReviewCheckpoint,
  shouldAutoReviewThread,
  type ReviewCheckpoint,
  type ThreadSelfReport,
} from "@/lib/thread-self-report";
import { streamFamiliarText } from "@/lib/familiar-stream";
import { usePromptEnhance } from "@/lib/use-prompt-enhance";
import { EnhanceControl, EnhanceStrip } from "@/components/composer-enhance";
import { AttachmentList, AttachmentThumb, InlineImageAttachments, InlineMediaAttachments, formatAttachmentBytes, isInlineImageAttachment, isInlineMediaAttachment } from "./chat-attachment-cards";
import { preloadMarkdownPreview } from "@/lib/markdown-preview";
import {
  type CreationRefreshState,
  onSendStart,
  onCreationSessionIdentified,
  onDoneCreationRefresh,
  onCreationRunTerminated,
  shouldReplacementRefreshOnDone,
} from "@/lib/chat-creation-refresh";
import { canPromoteDisplayedSession, ownsDisplayedView } from "@/lib/chat-session-ownership";
import { startSpan } from "@/lib/perf/marks";
import type { ChatSessionPromotionRequest } from "@/lib/chat-router-promotion";
import { markStartupSettled } from "@/lib/startup-gate";
import { sharedJsonFetch } from "@/lib/shared-json-fetch";
import { createPointerPressTracker, type PointerPressTracker } from "@/lib/pointer-press";

/** How long an identical usage-meter request is shared across re-runs (#5668). */
const USAGE_PLAN_REUSE_MS = 10_000;

// Chat history commonly arrives before syntax highlighting is needed. Warm the
// lightweight browser-only serializer while that request is in flight so
// settled messages do not first paint as raw Markdown.
preloadMarkdownPreview();

// CHAT-D3-07 perf: `replyFor` runs for every row on every render and parses the
// turn text (strip reasoning + Next paths) to decide whether the Reply action
// shows. During streaming that would re-parse the whole settled transcript on
// each token. Cache the boolean decision by the stable turn reference — settled
// turns keep their object, so they hit; only the streaming turn gets a fresh ref
// (correct miss). Module-scoped and keyed weakly, so dead turns are GC'd; the
// value is a pure function of the turn, so sharing across instances is safe.
const replyableTurnCache = new WeakMap<Turn, boolean>();

// `isLiveSnapshotActive` lives in @/lib/live-chat-snapshot so the staleness rule
// (the guard that stops a remounted view from inheriting a zombie "Streaming…"
// state) can be unit-tested without React. The full LiveChatGenerationSnapshot
// is structurally assignable to the helper's minimal SnapshotLiveness shape.

// `isLiveSnapshotActive` only proves the registry entry hasn't gone stale
// (unaborted + recently touched) — a generation that finished seconds ago
// still reads as "active" until its owning send's `finally` retires the
// entry. Adopting a snapshot like that (opening/refreshing a thread whose
// reply already landed) must repaint the transcript, but it must NOT clear
// sidebar attention: that reply already went through its own settlement, and
// re-clearing here would suppress a genuinely new human request that arrived
// in the same TTL window. Only a snapshot whose active leaf is still
// `pending` represents a generation actually awaiting a reply.
function isLiveGenerationPending(live: Pick<LiveChatGenerationSnapshot, "turns" | "activeLeafId">): boolean {
  return Boolean(live.turns.find((t) => t.id === live.activeLeafId)?.pending);
}

// A remounted view can evict and externally settle a stale/orphaned live
// snapshot before the original send owner's `finally` runs. Share that
// suppression by the generation controller: it is unique per run, survives
// remount adoption through the live registry, and does not leak if an orphaned
// owner never comes back to consume it.
const externallySettledChatAttentionControllers = createExternallySettledGenerationRegistry();
const adoptedPendingAttentionSettlementOwners = createAdoptedAttentionSettlementRegistry();
const APPROVAL_RELOAD_REQUIRED = "Reload this chat before sending answers so the saved request can be identified.";

type Props = {
  familiar: Familiar;
  sessionId: string | null;
  /** Opaque identity restored only for the original refused blank compose. */
  retryComposeId?: string;
  initialRetryRuntimeHost?: string | null;
  projectsRetryPassive?: boolean;
  /** Only the focused workspace pane owns shared Chat commands and debug state. */
  paneFocused?: boolean;
  session?: SessionRow | null;
  projectRoot?: string;
  /** Prompt handed off from the home composer. Auto-sent once on mount so the
   *  send runs through this view's streaming path instead of a detached fetch. */
  initialPrompt?: string;
  /** A reviewed onboarding starter, preserved as editable text without dispatch. */
  initialDraft?: string;
  /** Explicit task-card model forwarded through a native Board handoff. */
  initialModelOverride?: string;
  /** Task work can reserve its conversation id before mounting the bridge.
   * Allow that one first prompt to send into the reserved, otherwise-empty
   * conversation instead of treating it as a resumed thread. */
  autoSendInitialPrompt?: boolean;
  taskTitle?: string;
  /** Stable id for THIS handoff, for callers that can remount the view while
   * `initialPrompt` is still set. The auto-send guard is otherwise an instance
   * ref, so a remount re-arms it and sends the prompt twice — which is what the
   * Task Work cockpit did every time its pane-set-keyed Group remounted to show
   * the code rail (cave-6une3). Supplying this moves the latch out of the
   * instance and into `initial-prompt-handoff`, keyed by this id. */
  initialPromptHandoffId?: string | null;
  /** The Board reserved this Cave conversation id before any native harness
   * session exists, so the first send must not pass it as a resume token. */
  startNewConversation?: boolean;
  /** Files handed off from the home composer alongside `initialPrompt`; included
   *  in the auto-sent first message. */
  initialAttachments?: ChatAttachment[];
  initialControls?: InitialCommandControls;
  /** Provenance for a newly-created conversation (e.g. "eval" for eval-discuss
   *  threads). Persisted on the conversation so it can be surfaced/hidden by origin. */
  origin?: SessionOrigin;
  /** When set (with a changing nonce), opens the in-thread find on this query —
   *  used by the ⌘K Conversations result to jump to the matched message. */
  openFindQuery?: string;
  openFindNonce?: number;
  /** Voice new-chat: fire-once nonce; opens the voice call overlay for the
   *  freshly routed session (Home call button / pre-session promotion). */
  openVoiceNonce?: number;
  /** The session id `openVoiceNonce` was armed for. The nonce effect only
   *  consumes the request when this matches the live `sessionId` — guards
   *  against a late pre-session mint landing after the user has already
   *  switched this view to a different session. */
  openVoiceSessionId?: string;
  daemonRunning?: boolean;
  /** Workspace's current sidebar familiar filter — the scope its
   *  `/api/sessions/list` request is actually loaded under (null means "all
   *  familiars"). This is the list scope that can prove a session's absence,
   *  which can differ from this chat's own `familiar`/`session.familiarId`
   *  (a split pane showing a different familiar, or a caller that mounts
   *  ChatView outside Workspace's sidebar entirely). Left undefined by
   *  callers that don't track a list scope; Workspace's own attention-clear
   *  handler always re-derives and overrides the authoritative scope itself,
   *  so this is best-effort provenance on the emitted event, not the sole
   *  source of truth. */
  activeFamiliarId?: string | null;
  /** Roster used to promote this chat into a coven from the familiar rail. */
  familiars?: Familiar[];
  /** Workspace-owned session list; the starting page's "Continue" row reads it
   *  so no extra fetch rides on every new chat. */
  sessions?: SessionRow[];
  composerDraftKey?: string;
  onPanePreview?: (composerKey: string, excerpt: string) => void;
  composeInstance?: number;
  /** Freeze new-chat execution context before awaiting its first session id. */
  onComposeStarted?: () => void;
  onSessionStarted?: (request: ChatSessionPromotionRequest) => void;
  /** Pre-session voice call: ChatView created a conversation for the call;
   *  the router promotes it and re-enters via openVoiceNonce. */
  onVoiceSessionCreated?: (sessionId: string, projectRoot: string) => void;
  /** An auto-created call session was discarded (empty, hung up) while the
   *  view was still parked on it — the router returns the view to a fresh
   *  compose state instead of leaving the user composing into a deleted
   *  session. Not called when the user had already switched away. Passed the
   *  discarded session's id so the router can re-check it's still the one
   *  showing before navigating (cave-rl980 Task 4 final review) — the discard
   *  itself is async, and the user may have switched threads or familiars
   *  while it was in flight. */
  onVoiceSessionDiscarded?: (sessionId: string) => void;
  onSessionsChanged?: () => void;
  onSessionsDeleted: (sessionIds: readonly string[]) => void;
  /** Fires exactly when THIS view's own session is confirmed removed —
   *  archived, deleted, or a discarded empty voice/pre-session — immediately
   *  before onBack/onVoiceSessionDiscarded navigates away. Unlike
   *  onSessionsChanged/onSessionsDeleted (which also fire for unrelated
   *  refreshes), a consumer can treat this as an unambiguous removal signal
   *  for the exact session named, with no need to infer it from call order. */
  onSessionRemoved?: (sessionId: string, reason: SessionRemovalReason) => void;
  /** Passed the session this back navigation is for — the removal call sites
   *  below always pass their own (non-null) sessionId; the two "Back to
   *  sessions" render buttons pass whatever is currently shown. ChatRouter
   *  only actually navigates when it's still displaying that exact session
   *  (cave-rl980 Task 4 final review): setChatArchived/deleteChat
   *  are async, and by the time the request settles the user may have
   *  already switched to a different thread or familiar, whose view must
   *  never be clobbered by a now-irrelevant completion. */
  onBack?: (sessionId: string | null) => void;
  onSlashCommand?: (command: string, args: string) => boolean;
  onOpenOnboarding?: () => void;
  /** Reverse navigation for a chat that's linked to a board task — clicking
   *  the Task chip in the context strip routes back to the board with the
   *  card focused. The link is bidirectional; this is the chat→task side. */
  onOpenTask?: (cardId: string) => void;
  onOpenUrl?: (url: string) => void;
  onOpenPreview?: (url: string) => void;
  onProjectRootChange?: (
    projectRoot: string | null,
    runtimeHost: string | null,
  ) => void;
};

export type ChatViewHandle = {
  clearTranscript: () => void;
  runSlash: (command: string) => void;
};

// "revalidating": the desktop's encrypted offline copy painted first while the
// network load is still in flight (#5583). The thread is live and sendable;
// only a network failure turns it into the read-only "offline" state.
/** Perf span: opening a thread until its transcript first paints (#5448). */
const THREAD_OPEN_SPAN = "chat:thread-open";

type FailedSend = {
  text: string;
  attachments: ChatAttachment[];
  mentionedFiles?: string[];
  promptOverride?: string;
  /** Snapshot of the attempted branch/project/model intent for an honest retry. */
  options?: ChatSendOptions;
  /** Snapshot from the attempt, never the controls currently visible later. */
  controls?: ChatSendControls;
};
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

type ChatSendOptions = {
  promptOverride?: string;
  parentTurnId?: string | null;
  /** Explicit queue-time metadata. `undefined` keeps the direct-send default;
   *  `null` intentionally preserves that no session model was selected. */
  modelOverride?: string | null;
  /** Explicit request semantics; Runtime default may carry an empty one-turn model. */
  modelOverrideScope?: "next-message" | "session" | "runtime-default";
  projectRoot?: string;
  mentionedFilesRoot?: string;
};
type ChatSendControls = {
  thinkingEffort: ComposerThinkingEffort;
  responseSpeed: ComposerResponseSpeed;
  modelControls?: ModelControlValues;
  permissionMode: CommandPermissionMode;
  runtimeHost?: string;
  /** Present only for queued messages: null means preserve the queue-time
   *  automatic host choice rather than reading a later composer selection. */
  queuedRuntimeHost?: string | null;
};
/** A follow-up held until the active turn settles successfully. Kept outside
 *  the transcript until delivery so a queued prompt is never mistaken for a
 *  turn the familiar has already received. */
type QueuedChatMessage = {
  id: string;
  /** An observed run must settle successfully before this item can auto-send. */
  observedRunId?: string | null;
  text: string;
  attachments: ChatAttachment[];
  mentionedFiles: string[];
  options?: ChatSendOptions;
  controls: ChatSendControls;
};
// Settles exactly one sidebar-attention reconciliation per generation. An
type LiveStreamGeneration = {
  sessionId: string | null;
  originSessionId: string | null;
  sessionAliases: Set<string>;
  controller: AbortController;
  runId: string;
  responseText: CanonicalResponseBuffer;
  clearWatermark: string;
  streamHealth: () => ChatStreamClientHealth;
  markAttentionCleared: (sessionId: string) => void;
  markPersistenceConfirmed: () => void;
  reconcileCanonicalSessions: () => void;
};
function liveStreamMetadata(liveGeneration: LiveStreamGeneration): LiveChatGenerationMetadata {
  return {
    runId: liveGeneration.runId,
    streamHealth: liveGeneration.streamHealth(),
    clearWatermark: liveGeneration.clearWatermark,
  };
}
type ComposerThinkingEffort = CommandThinkingEffort;
type ComposerResponseSpeed = CommandResponseSpeed;

// Fallback cap when the computed CSS max-height can't be read; kept in sync with
// the .cave-composer-input rule (13 lines: 13*24 + 20px padding).
const COMPOSER_MAX_HEIGHT = 332;
// Persist the in-progress composer text so a page reload doesn't eat a
// half-written message. Callers can isolate mounted composers while the
// default retains the original shared slot.
export const DEFAULT_CHAT_COMPOSER_DRAFT_KEY = "cave:chat-composer-draft:v1";
const COMPOSER_DRAFT_WRITE_DELAY_MS = 250;
// Persisted ↑/↓ prompt-history recall stack for the chat composer.
const COMPOSER_HISTORY_KEY = "cave:chat-composer-history:v1";
// Streaming text flush window (cave-w50e): assistant_chunk frames arrive
// ~one per token; buffering them for this long collapses dozens of React
// commits (each a full turns map + registry advance) into one, while staying
// well under perception threshold (~2-3 frames). Non-chunk events and stream
// end flush immediately, so ordering and final text are exact.
const CHUNK_FLUSH_MS = 40;
const CHAT_BRIDGE_WAIT_NOTICE_MS = 15_000;
const CHAT_ATTACHMENT_ACCEPT = [
  "image/*",
  "video/*",
  "audio/*",
  "application/pdf",
  "application/json",
  "application/zip",
  "application/x-zip-compressed",
  "text/*",
  ".txt",
  ".md",
  ".markdown",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".csv",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".css",
  ".scss",
  ".html",
  ".xml",
  ".zip",
  ".rs",
  ".go",
  ".py",
  ".rb",
  ".swift",
  ".java",
  ".kt",
  ".sh",
  ".zsh",
  ".fish",
  ".sql",
  ".log",
].join(",");


function shouldKeepLiveNewChatState({
  sessionId,
  currentSessionId,
  liveSessionId,
  turnCount,
}: {
  sessionId: string | null;
  currentSessionId: string | null;
  liveSessionId: string | null;
  turnCount: number;
}): boolean {
  return Boolean(
    sessionId &&
      currentSessionId === sessionId &&
      (turnCount > 0 || liveSessionId === sessionId),
  );
}

function upsertProgressEvent(
  progress: ProgressEvent[] | undefined,
  incoming: {
    id?: string;
    label: string;
    detail?: string;
    status?: "running" | "done" | "notice" | "error";
    durationMs?: number;
    createdAt?: string;
  },
): ProgressEvent[] {
  const event: ProgressEvent = {
    id: incoming.id ?? crypto.randomUUID(),
    label: incoming.label,
    detail: incoming.detail,
    status: incoming.status ?? "running",
    createdAt: incoming.createdAt ?? new Date().toISOString(),
    durationMs: incoming.durationMs,
  };
  const existing = progress?.findIndex((item) => item.id === event.id) ?? -1;
  if (existing < 0) return [...(progress ?? []), event];
  return (progress ?? []).map((item, index) =>
    index === existing
      ? {
          ...item,
          ...event,
          detail: event.detail ?? item.detail,
          durationMs: event.durationMs ?? item.durationMs,
        }
      : item,
  );
}

function settleRunningProgress(
  progress: ProgressEvent[] | undefined,
  status: "done" | "error",
): ProgressEvent[] | undefined {
  if (!progress?.length) return progress;
  return progress.map((item) => (item.status === "running" ? { ...item, status } : item));
}

/** Settle one still-"running" step once later evidence proves it finished.
 *  The server only settles "harness-start" when the process EXITS, so
 *  "Starting <harness>" would otherwise spin as the live activity headline for
 *  the entire reply; streamed text or a tool event proves the start completed.
 *  Reference-stable when nothing matches, and a later server update for the
 *  same id (exit label + duration) still lands via the normal upsert. */
function settleProgressEventById(
  progress: ProgressEvent[] | undefined,
  id: string,
): ProgressEvent[] | undefined {
  if (!progress?.some((item) => item.id === id && item.status === "running")) return progress;
  return progress.map((item) =>
    item.id === id && item.status === "running" ? { ...item, status: "done" as const } : item,
  );
}

function fmtDuration(ms?: number): string | null {
  if (ms == null || ms < 0) return null;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

function DurationText({ durationMs }: { durationMs?: number }) {
  const duration = fmtDuration(durationMs);
  return duration ? <span className="font-mono text-[length:var(--text-2xs)] tabular-nums text-[var(--text-muted)]">{duration}</span> : null;
}

/** The tone of a call's outcome chip (.cave-tool-status). Live states and
 *  failures carry a tint; a finished, successful call reads as muted text;
 *  rejected, cancelled and unknown outcomes take a neutral fill. The label
 *  beside it is always the exact state word, so colour never stands alone. */
function toolStatusTone(status: ToolStatus): "active" | "error" | "ok" | "neutral" {
  return status === "error" ? "error" : isToolActive(status) ? "active" : status === "ok" ? "ok" : "neutral";
}

type ErrorStripTool = { id: string; name: string; input?: string; output?: string; status: ToolStatus; durationMs?: number };
type ErrorStripStep = { id: string; label: string; detail?: string; status: "running" | "done" | "notice" | "error" };
type ErrorStripTurn = { tools?: ErrorStripTool[]; progress?: ErrorStripStep[]; lifecycle?: string };

/** Only display fixed server output or a strictly validated redacted launch
 * record. Progress detail normally can contain project output. */
function safeRuntimeProcessDetail(step: ErrorStripStep): string | null {
  if (!step.detail) return null;
  if (step.id === "runtime-process") {
    const match = /^Exit code (\d+); (runtime diagnostic output was withheld to protect local data|the runtime did not emit an error message)\.$/.exec(step.detail);
    return match ? `Exit code ${match[1]}. ${match[2]}.` : null;
  }
  if (step.id !== "runtime-launch-diagnostics") return null;
  try {
    const value = JSON.parse(step.detail) as {
      schemaVersion?: unknown; runner?: unknown; privacy?: unknown; failure?: { kind?: unknown; exitCode?: unknown; emittedDiagnostic?: unknown };
      launcher?: { command?: unknown; availability?: unknown; source?: unknown; pathEntryIndex?: unknown; installKind?: unknown };
      adapter?: { command?: unknown; availability?: unknown; source?: unknown; pathEntryIndex?: unknown; installKind?: unknown };
    };
    const command = (entry: typeof value.launcher): string | null => {
      if (!entry || !["coven", "codex"].includes(String(entry.command))) return null;
      if (!["ready", "missing", "unlaunchable", "probe_failed", "unsupported_runtime"].includes(String(entry.availability))) return null;
      if (!["absolute-command", "PATH", "coven-adapter", "unresolved"].includes(String(entry.source))) return null;
      if (entry.pathEntryIndex !== undefined && (!Number.isInteger(entry.pathEntryIndex) || Number(entry.pathEntryIndex) < 0 || Number(entry.pathEntryIndex) >= 512)) return null;
      if (entry.pathEntryIndex !== undefined && entry.source !== "PATH") return null;
      if (entry.installKind !== undefined && !["managed", "node-package", "system", "user-local", "custom"].includes(String(entry.installKind))) return null;
      const index = entry.pathEntryIndex === undefined ? "" : `, PATH entry ${entry.pathEntryIndex}`;
      const install = entry.installKind === undefined ? "" : `, ${entry.installKind}`;
      return `${entry.command}: ${entry.availability} via ${entry.source}${index}${install}`;
    };
    if (
      value.schemaVersion !== 1 ||
      value.privacy !== "paths-and-environment-values-redacted" ||
      !["coven", "codex", "claude"].includes(String(value.runner)) ||
      !value.failure ||
      value.failure.kind !== "process-exit" ||
      (value.failure.exitCode !== null && !Number.isInteger(value.failure.exitCode)) ||
      typeof value.failure.emittedDiagnostic !== "boolean"
    ) return null;
    const exit = value.failure.exitCode === null ? "exit code unavailable" : `exit code ${value.failure.exitCode}`;
    const entries = [command(value.launcher), command(value.adapter)].filter((entry): entry is string => Boolean(entry));
    return entries.length ? `${exit}; ${entries.join("; ")}.` : exit;
  } catch {
    return null;
  }
}

/** Inline error/debug strip between the transcript and the composer. Shows the
 *  latest chat error message + code plus metadata-only failure diagnostics.
 *  Tool input/output and step detail can contain project content, paths, or
 *  credentials, so they are deliberately never rendered or copied here.
 *  Auto-expands on every new error (keyed on `errorSeq`). */
function ChatErrorStrip({
  message,
  code,
  errorSeq,
  failingTurn,
  canRetry,
  busy,
  onRetry,
  onOpenDebug,
  onOpenSetup,
  authFamiliarId,
  onDismiss,
  addProjectLabel,
  addingProject,
  onAddProject,
  onOpenProjects,
  onConfirmFolder,
  confirmingFolder,
  onUseHarness,
  harnessId,
  pickProjectOptions,
  onPickProject,
  onRegisterProject,
  onStopEarlierRun,
  usageLimitModel,
  modelOptions,
  modelInventory,
  onRetryWithModel,
  onManageUsage,
  localRefusal,
  accessFix,
}: {
  message: string;
  /** Access refusal fix row (#6445): actions that can clear it, never one that can't. */
  accessFix?: {
    actions: AccessFixAction[];
    familiarName: string;
    projectName: string | null;
    /** The actions cover every way out, so the plain Retry (which can only fail again) is hidden. */
    replacesRetry: boolean;
    busy: boolean;
    onGrantWriteAndRetry: () => void;
    onRetryExplore: () => void;
    onRetryBuild: () => void;
    onOpenProjectAccess: () => void;
  };
  code?: string;
  errorSeq: number;
  failingTurn: ErrorStripTurn | null;
  canRetry: boolean;
  busy: boolean;
  onRetry: () => void;
  onOpenDebug: () => void;
  onDismiss: () => void;
  /** When set, this failure was a 403 project-access denial: render a primary
   *  action that registers the chat's cwd as a project and retries. */
  addProjectLabel?: string;
  addingProject?: boolean;
  onAddProject?: () => void;
  /** When set, the chat's project folder is gone (project_root_unavailable):
   *  render a primary action that opens the Projects tab to re-point it (cave-ivcc). */
  onOpenProjects?: () => void;
  /** When set, the server refused an unconfirmed project folder and named the
   *  project: render a primary action that confirms that folder in place
   *  (the settings Touch ID ceremony) and retries (#6560). */
  onConfirmFolder?: () => void;
  confirmingFolder?: boolean;
  /** Switch the familiar to this harness and retry (harness-failure fix row). */
  onUseHarness?: (harnessId: string) => void | Promise<void>;
  /** Open the Setup wizard overlay (soft, not a route change) when the coven
   *  CLI is unresolvable — the composer message is preserved for retry (#2618). */
  onOpenSetup?: () => void;
  authFamiliarId?: string;
  /** The runtime the failing send used — lets the auth-failure fix row name
   *  it and offer its exact login command (cave-f6ol). */
  harnessId?: string | null;
  /** When set, this failure was a 400 project_root_required: the chat has no
   *  root anywhere. Render an inline registered-project picker; choosing one
   *  adopts it for the chat and retries the failed send there (cave-yjnr). */
  pickProjectOptions?: { id: string; name: string }[];
  onPickProject?: (projectId: string) => void;
  /** Zero registered projects: the inline resolve is registering a folder —
   *  opens the shared add-project flow (native picker + web fallback). */
  onRegisterProject?: () => void;
  /** When set, the send was refused with 409 chat_run_active: render an
   *  action that stops the earlier run this view no longer tracks. */
  onStopEarlierRun?: () => void;
  /** Usage-limit recovery (#5938): the Cave model id the failed send asked
   *  for (null = runtime default), the runtime's inventory to pick another
   *  from, and the one-turn retry. The strip never re-sends the same model. */
  usageLimitModel?: string | null;
  modelOptions?: RuntimeModelOption[];
  modelInventory?: ComposerModelInventory;
  onRetryWithModel?: (modelId: string) => void;
  /** Opens the runtime vendor's usage page through the host's URL path. */
  onManageUsage?: () => void;
  /** The send was refused for a local session before anything ran (#6095). */
  localRefusal?: LocalCodexRefusalCode;
}) {
  const { copied, copy } = useCopy();
  const usageLimit = code === "harness_usage_limit";
  const erroredTools = (failingTurn?.tools ?? []).filter((t) => t.status === "error");
  const erroredSteps = (failingTurn?.progress ?? []).filter((p) => p.status === "error");
  // The refused `connect` step only repeats the message above, so it says
  // that instead of claiming detail is withheld. It applies only while the
  // message still names the refusal; every other step keeps the fallback.
  const refusalShown = Boolean(localRefusal && message.includes(localRefusal));
  const hasDetail = Boolean(code) || erroredTools.length > 0 || erroredSteps.length > 0;
  const [open, setOpen] = useState(true);
  // Re-expand whenever a *new* error fires so the latest detail is front-and-centre.
  useEffect(() => {
    setOpen(true);
  }, [errorSeq]);

  // Keep the unredacted failure context in-memory solely for established
  // recovery classification (adapter switch and sign-in remediation). It must
  // never be rendered, copied, or included in telemetry/diagnostics.
  const recoveryText = useMemo(() => {
    const lines: string[] = [message];
    if (code) lines.push(`code: ${code}`);
    for (const t of erroredTools) {
      const dur = fmtDuration(t.durationMs);
      lines.push(`\ntool: ${t.name} ✗ error${dur ? ` (${dur})` : ""}`);
      if (t.input) lines.push(t.input);
      if (t.output) lines.push(t.output);
    }
    for (const p of erroredSteps) {
      lines.push(`\nstep: ${p.label} ✗ error`);
      if (p.detail) lines.push(p.detail);
    }
    return lines.join("\n");
  }, [message, code, erroredTools, erroredSteps]);

  // This is the only diagnostic text that leaves the component. Keep it
  // deliberately structural: no dynamic tool names, input, output, labels,
  // or error detail can cross this boundary.
  const detailText = useMemo(() => {
    const lines: string[] = ["Chat request did not complete."];
    if (code && /^[a-z0-9_]{1,80}$/i.test(code)) lines.push(`code: ${code}`);
    if (erroredTools.length) lines.push(`failed tools: ${erroredTools.length}`);
    if (erroredSteps.length) lines.push(`failed steps: ${erroredSteps.length}`);
    return lines.join("\n");
  }, [code, erroredTools.length, erroredSteps.length]);

  // Harness/runtime failures get an inline fix row (switch adapter / copy the
  // quoted `coven adapter …` commands) instead of ending at the message.
  const harnessFailure = useMemo(
    () => code === "harness_auth_required" || usageLimit ? null : parseHarnessFailure(recoveryText),
    [code, recoveryText, usageLimit],
  );
  // Sign-in failures land here at the FIRST message (the wizard greens on
  // install, never auth) — surface the runtime's login command instead of
  // ending at raw stderr (cave-f6ol).
  const authFailure = useMemo(
    () => usageLimit ? null : parseHarnessAuthFailure(
      code === "harness_auth_required" ? "authentication required"
        : code === "harness_auth_configuration_required" ? "api key missing" : recoveryText,
      harnessId,
    ),
    [code, recoveryText, harnessId, usageLimit],
  );
  // A preflight-confirmed missing runtime (or the legacy Coven ENOENT path)
  // gets a soft Setup recovery instead of a bare error + generic Retry. The
  // message stays in the composer for retry (#2618, #3862).
  const runtimeMissing = useMemo(
    () =>
      code === "runtime_missing"
      || /Coven CLI (?:not found on PATH|was found as a Windows launcher shim|is installed as a Windows command shim)/i.test(message)
      || /Windows PowerShell was not found at its system location, so Coven CLI cannot be launched/i.test(message)
      || code === "ENOENT",
    [message, code],
  );

  const btn =
    "focus-ring inline-flex shrink-0 items-center gap-1 rounded-md border border-[color-mix(in_oklch,var(--color-warning)_42%,transparent)] bg-[var(--bg-base)]/35 px-2 py-1 text-[length:var(--text-xs)] font-medium text-[var(--color-warning)] transition-colors hover:bg-[var(--bg-raised)] disabled:opacity-40";
  // The one primary action a fix row may carry (same accent as "Add project").
  const primaryBtn =
    "focus-ring inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--accent-presence)]/50 bg-[color-mix(in_oklch,var(--accent-presence)_16%,transparent)] px-2 py-1 text-[length:var(--text-xs)] font-semibold text-[var(--accent-presence)] transition-colors hover:bg-[color-mix(in_oklch,var(--accent-presence)_24%,transparent)] disabled:opacity-40";
  const pre =
    "max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-r border-l-2 border-[color-mix(in_oklch,var(--color-warning)_45%,transparent)] bg-[var(--bg-base)]/45 px-2.5 py-1.5 font-mono text-[length:var(--text-xs)] leading-relaxed text-[var(--text-secondary)]";
  // Small mono kicker naming which tool/step produced the quoted reason below.
  const kicker =
    "mb-1 font-mono text-[length:var(--text-2xs)] font-medium tracking-wide text-[color-mix(in_oklch,var(--color-warning)_72%,var(--text-secondary))]";

  return (
    <div
      role="alert"
      className="cave-chat-error-strip shrink-0 border-t border-[color-mix(in_oklch,var(--color-warning)_40%,transparent)] bg-[color-mix(in_oklch,var(--color-warning)_14%,transparent)] text-[var(--color-warning)]"
    >
      <div className="mx-auto w-full max-w-[var(--cave-chat-measure)]">
      {/* The row wraps so the code badge and buttons never squeeze the
          reason to zero width in a phone composer (#6445). */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-5 py-2 text-xs">
        <Icon name="ph:warning-fill" width={13} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1 basis-56 break-words font-medium">{message}</span>
        {code && code !== "harness_auth_required" && code !== "harness_auth_configuration_required" && !usageLimit ? (
          <span className="shrink-0 rounded border border-[color-mix(in_oklch,var(--color-warning)_42%,transparent)] bg-[var(--bg-base)]/35 px-1.5 py-0.5 font-mono text-[length:var(--text-2xs)]">
            {code}
          </span>
        ) : null}
        {/* Six buttons are wider than a phone: they wrap, so Dismiss stays reachable. */}
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {hasDetail ? (
            <button data-disclosure-trigger="" type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={btn}>

              {open ? "Hide" : "Details"}
            </button>
          ) : null}
          <button type="button" onClick={() => copy(detailText)} className={btn}>
            <Icon name={copied ? "ph:check-bold" : "ph:copy"} width={11} aria-hidden />
            {copied ? "Copied" : "Copy"}
          </button>
          <button type="button" onClick={onOpenDebug} className={btn}>
            <Icon name="ph:bug-bold" width={11} aria-hidden />
            Debug
          </button>
          {onAddProject ? (
            <button
              type="button"
              onClick={onAddProject}
              disabled={addingProject}
              className="focus-ring inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--accent-presence)]/50 bg-[color-mix(in_oklch,var(--accent-presence)_16%,transparent)] px-2 py-1 text-[length:var(--text-xs)] font-semibold text-[var(--accent-presence)] transition-colors hover:bg-[color-mix(in_oklch,var(--accent-presence)_24%,transparent)] disabled:opacity-40"
            >
              <Icon name={addingProject ? "ph:arrows-clockwise" : "ph:folders-bold"} width={11} className={addingProject ? "animate-spin" : undefined} aria-hidden />
              {addingProject ? "Adding…" : (addProjectLabel ?? "Add project")}
            </button>
          ) : null}
          {onConfirmFolder ? (
            <button
              type="button"
              onClick={onConfirmFolder}
              disabled={confirmingFolder || busy}
              className={primaryBtn}
            >
              <Icon name={confirmingFolder ? "ph:arrows-clockwise" : "ph:seal-check"} width={11} className={confirmingFolder ? "animate-spin" : undefined} aria-hidden />
              {confirmingFolder ? "Confirming…" : "Confirm folder"}
            </button>
          ) : null}
          {onOpenProjects ? (
            <button
              type="button"
              onClick={onOpenProjects}
              className="focus-ring inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--accent-presence)]/50 bg-[color-mix(in_oklch,var(--accent-presence)_16%,transparent)] px-2 py-1 text-[length:var(--text-xs)] font-semibold text-[var(--accent-presence)] transition-colors hover:bg-[color-mix(in_oklch,var(--accent-presence)_24%,transparent)]"
            >
              <Icon name="ph:folders-bold" width={11} aria-hidden />
              Open projects
            </button>
          ) : null}
          {onStopEarlierRun ? (
            <button type="button" onClick={onStopEarlierRun} className={btn}>
              <Icon name="ph:stop-fill" width={11} aria-hidden />
              Stop earlier turn
            </button>
          ) : null}
          {canRetry && !usageLimit && !(accessFix?.replacesRetry && accessFix.actions.length) ? (
            <button type="button" onClick={onRetry} disabled={busy} className={btn}>
              <Icon name="ph:arrow-clockwise" width={11} aria-hidden />
              Retry
            </button>
          ) : null}
          <button type="button" onClick={onDismiss} aria-label="Dismiss error" className={btn}>
            <Icon name="ph:x-bold" width={11} aria-hidden />
          </button>
        </div>
      </div>
      {accessFix?.actions.length ? (
        <AccessFixActions
          actions={accessFix.actions}
          familiarName={accessFix.familiarName}
          projectName={accessFix.projectName}
          busy={accessFix.busy}
          onGrantWriteAndRetry={accessFix.onGrantWriteAndRetry}
          onRetryExplore={accessFix.onRetryExplore}
          onRetryBuild={accessFix.onRetryBuild}
          onOpenProjectAccess={accessFix.onOpenProjectAccess}
          buttonClassName={btn}
          primaryClassName={primaryBtn}
        />
      ) : null}
      {code === "harness_empty_response" && onOpenSetup ? (
        <div className="px-5 pb-2">
          <button type="button" className={primaryBtn} onClick={onOpenSetup}>Open Setup</button>
        </div>
      ) : null}
      {usageLimit && onRetryWithModel ? (
        <UsageLimitFixRow
          model={usageLimitModel ?? null}
          harnessId={harnessId ?? null}
          modelOptions={modelOptions ?? []}
          modelInventory={modelInventory}
          busy={busy}
          onPickModel={onRetryWithModel}
          onManageUsage={onManageUsage}
          buttonClassName={btn}
          primaryClassName={primaryBtn}
        />
      ) : null}
      {harnessFailure ? (
        <HarnessFixActions
          failure={harnessFailure}
          busy={busy}
          onUseHarness={onUseHarness}
          buttonClassName={btn}
          className="px-5 pb-2"
        />
      ) : null}
      {!harnessFailure && authFailure ? (
        <AuthFixRow
          failure={authFailure}
          canConnect={code === "harness_auth_required"}
          authFamiliarId={authFamiliarId}
          buttonClassName={btn}
        />
      ) : null}
      {!harnessFailure && !authFailure && runtimeMissing ? (
        <div className="flex flex-wrap items-center gap-2 px-5 pb-2 text-[length:var(--text-xs)]">
          <span className="min-w-0">
            This runtime isn&apos;t resolvable from the app&apos;s environment. Open Setup to install or repair
            it, then retry — your message is kept.
          </span>
          <button type="button" onClick={onOpenSetup} className={btn}>
            <Icon name="ph:wrench" width={11} aria-hidden />
            Open Setup
          </button>
        </div>
      ) : null}
      {!harnessFailure && !authFailure && !runtimeMissing && onPickProject && pickProjectOptions ? (
        <div className="flex flex-wrap items-center gap-2 px-5 pb-2 text-[length:var(--text-xs)]">
          {pickProjectOptions.length ? (
            <>
              <span className="min-w-0">Run this chat in one of your projects:</span>
              <select
                className="focus-ring shrink-0 rounded-md border border-[color-mix(in_oklch,var(--color-warning)_42%,transparent)] bg-[var(--bg-base)]/60 px-2 py-1 text-[length:var(--text-xs)] font-medium text-[var(--text-primary)]"
                defaultValue=""
                disabled={busy}
                aria-label="Pick a project to run this chat in"
                onChange={(event) => {
                  if (event.target.value) onPickProject(event.target.value);
                }}
              >
                <option value="" disabled>
                  Pick a project…
                </option>
                {pickProjectOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
              <span className="min-w-0">
                No projects are available to this familiar. Register a folder or request access to a project.
              </span>
              {onRegisterProject ? (
                <button type="button" onClick={onRegisterProject} className={btn}>
                  <Icon name="ph:folders-bold" width={11} aria-hidden />
                  Register a folder…
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      {hasDetail && open ? (
        <div className="border-t border-[color-mix(in_oklch,var(--color-warning)_22%,transparent)] px-5 pb-2.5 pt-2">
          <div className="mb-1.5 text-[length:var(--text-2xs)] font-semibold uppercase tracking-wide text-[color-mix(in_oklch,var(--color-warning)_70%,var(--text-secondary))]">
            Why it failed
          </div>
          <div className="max-h-48 space-y-2.5 overflow-auto">
            {erroredTools.map((t) => (
              <div key={t.id}>
                <div className={kicker}>
                  tool failure
                  {t.durationMs != null ? ` · ${fmtDuration(t.durationMs)}` : ""}
                </div>
                <pre className={pre}>A tool failed. Its input and output are withheld to protect project data.</pre>
              </div>
            ))}
            {erroredSteps.map((p) => refusalShown && p.id === "connect" ? (
              <div key={p.id}>
                <div className={kicker}>request refused</div>
                <pre className={pre}>Nothing ran. The reason is shown above.</pre>
              </div>
            ) : (
              <div key={p.id}>
                <div className={kicker}>step failure</div>
                <pre className={pre}>{safeRuntimeProcessDetail(p) ?? "A runtime step failed. Its detail is withheld to protect project data."}</pre>
              </div>
            ))}
            {erroredTools.length === 0 && erroredSteps.length === 0 ? (
              <div className="text-[length:var(--text-xs)] text-[var(--text-secondary)]">
                No tool output captured for this turn. Open Debug for the full session events.
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      </div>
    </div>
  );
}

/** Fixed vendor page for Claude's plan usage. Never taken from provider text:
 *  the runtime's own notice can carry a tracking URL (#5938). */
const CLAUDE_USAGE_SETTINGS_URL = "https://claude.ai/settings/usage";

/** Usage-limit fix row (#5938): the plan allowance for the selected model is
 *  spent, so a plain Retry would re-send the exhausted model. Offer a one-turn
 *  switch to another model from the runtime's inventory (the exhausted id is
 *  left out) or to the runtime default. Renders only Cave's own copy and
 *  model ids; the provider's notice never reaches this row. */
function UsageLimitFixRow({
  model,
  harnessId,
  modelOptions,
  modelInventory,
  busy,
  onPickModel,
  onManageUsage,
  buttonClassName,
  primaryClassName,
}: {
  model: string | null;
  harnessId: string | null;
  modelOptions: RuntimeModelOption[];
  modelInventory?: ComposerModelInventory;
  busy: boolean;
  /** Retries the failed send with this model for the next message only;
   *  an empty id means the runtime default. */
  onPickModel: (modelId: string) => void;
  onManageUsage?: () => void;
  buttonClassName: string;
  primaryClassName: string;
}) {
  const { announce } = useAnnouncer();
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const exhaustedModel = model ? runtimeModelLabel(model, modelOptions) ?? model : "the runtime default model";
  const otherModels = useMemo(
    () => modelOptions.filter((option) => option.id !== model),
    [modelOptions, model],
  );
  const pick = (next: string | null) => {
    const id = next ?? "";
    const label = id ? runtimeModelLabel(id, modelOptions) ?? id : "the runtime default model";
    announce(`Retrying with ${label} for this message.`);
    onPickModel(id);
  };
  return (
    <div className="flex flex-wrap items-center gap-2 px-5 pb-2 text-[length:var(--text-xs)]">
      <span className="min-w-0">
        You&apos;ve used up the quota for {exhaustedModel}. Pick another model for this message, or try
        again after the limit resets.
      </span>
      <button
        ref={anchorRef}
        type="button"
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={primaryClassName}
      >
        <Icon name="ph:arrows-left-right" width={11} aria-hidden />
        Use another model…
      </button>
      <ComposerModelPopover
        open={open}
        onOpenChange={setOpen}
        anchorRef={anchorRef}
        placement="top-start"
        runtime={harnessId ?? ""}
        modelValue=""
        modelOptions={otherModels}
        modelInventory={modelInventory}
        onPickModel={(id) => { if (id) pick(id); }}
      />
      <button type="button" disabled={busy} onClick={() => pick(null)} className={buttonClassName}>
        <Icon name="ph:arrow-clockwise" width={11} aria-hidden />
        Use runtime default
      </button>
      {harnessId === "claude" && onManageUsage ? (
        <button type="button" onClick={onManageUsage} className={buttonClassName}>
          <Icon name="ph:arrow-square-out" width={11} aria-hidden />
          Manage usage
        </button>
      ) : null}
    </div>
  );
}

/** Runtime sign-in fix row: start the CLI's interactive login in a dedicated
 *  terminal, then let the user retry the unchanged message. */
function AuthFixRow({
  failure,
  canConnect,
  authFamiliarId,
  buttonClassName,
}: {
  failure: HarnessAuthFailure;
  canConnect: boolean;
  authFamiliarId?: string;
  buttonClassName: string;
}) {
  const { copied, copy } = useCopy();
  const { announce } = useAnnouncer();
  const [connecting, setConnecting] = useState(false);
  const runtime = failure.harnessLabel ?? "The runtime";
  return (
    <div className="flex flex-wrap items-center gap-2 px-5 pb-2 text-[length:var(--text-xs)]">
      <span className="min-w-0">
        {failure.kind === "configuration" ? (
          <>{runtime} needs its API key or credentials repaired in this familiar&apos;s Vault. Retry after saving.</>
        ) : <>{runtime} isn&apos;t signed in.</>}
        {failure.kind === "login" && failure.loginCommand ? (
          <>
            {" "}Run{" "}
            <code className="rounded bg-[var(--bg-base)]/40 px-1 py-0.5 font-mono text-[length:var(--text-2xs)]">
              {failure.loginCommand}
            </code>{" "}
            to sign in, then retry.
          </>
        ) : failure.kind === "login" ? (
          " Sign in from a terminal, then retry."
        ) : null}
      </span>
      {failure.kind === "configuration" && authFamiliarId ? (
        <HarnessAuthVaultButton familiarId={authFamiliarId} className={buttonClassName} />
      ) : null}
      {failure.loginCommand ? (
        <>
          {canConnect && failure.kind === "login" && ["codex", "claude", "copilot"].includes(failure.harness ?? "") ? (
            <button type="button" onClick={(event) => {
              // WebKit does not focus buttons on every pointer activation.
              event.currentTarget.focus({ preventScroll: true });
              setConnecting(true);
              announce(`Opening ${runtime} sign-in terminal.`);
            }} className={buttonClassName}>
              <Icon name="ph:plug" width={11} aria-hidden />
              Sign in to {runtime}
            </button>
          ) : null}
          <button type="button" onClick={() => copy(failure.loginCommand!)} className={buttonClassName}>
            <Icon name={copied ? "ph:check-bold" : "ph:copy"} width={11} aria-hidden />
            {copied ? "Copied" : "Copy command"}
          </button>
          {connecting ? <HarnessAuthTerminal failure={failure} onClose={() => setConnecting(false)} /> : null}
        </>
      ) : null}
    </div>
  );
}

/** CHAT-D12-02: compact per-turn token/cost readout ("12.4k tok · $0.08")
 *  with the full breakdown in the tooltip. Renders nothing when the harness
 *  emitted no usage (e.g. the OpenClaw bridge). */
function UsageText({ usage, costUsd }: { usage?: TurnUsage; costUsd?: number }) {
  const summary = usageSummary(usage, costUsd);
  if (!summary) return null;
  return (
    <span
      className="font-mono text-[length:var(--text-2xs)] text-[var(--text-muted)]"
      title={usageBreakdown(usage, costUsd) ?? undefined}
    >
      {summary}
    </span>
  );
}

function lifecycleLabel(lifecycle: ChatTurnLifecycle): string {
  switch (lifecycle) {
    case "queued":
      return "Queued";
    case "connecting":
      return "Connecting";
    case "streaming":
      return "Writing";
    case "tooling":
      return "Using tools";
    case "cancelled":
      return "Cancelled";
    case "failed":
      return "Failed";
    case "complete":
      return "Complete";
  }
}

// ── ChatEmptyState ────────────────────────────────────────────────────────────
// The familiar's task-aware starting page lives in chat-empty-state.tsx; this
// view arms/executes its "Start a task" card-follows-chat flow (see
// handleEvent's "session" case).

/** Codex/ChatGPT-style overflow menu. Collapses ALL of the session's secondary
 *  controls — project selection, thinking toggle, reflect, voice call, debug,
 *  delete — into a single kebab so the header reads as title + quiet metadata
 *  plus Find, instead of a row of competing icons. Project selection is one
 *  compact "Project: <name>" row that opens the shared searchable picker
 *  (anchored to the same kebab trigger), not an inline list of every project.
 *  Delete keeps its two-step guard: the danger item swaps the menu body to a
 *  confirm view before anything commits. */
// Message-shaped placeholder shown while an existing transcript is restoring —
// alternating assistant (left) / user (right) ghost bubbles instead of a bare
// notice, matching the app-wide skeleton convention.
function ChatHistorySkeleton() {
  const rows: { side: "left" | "right"; width: string; lines: number }[] = [
    { side: "left", width: "62%", lines: 3 },
    { side: "right", width: "46%", lines: 2 },
    { side: "left", width: "70%", lines: 2 },
    { side: "right", width: "38%", lines: 1 },
    { side: "left", width: "56%", lines: 3 },
  ];
  return (
    <div className="flex flex-col gap-5 py-4" role="status" aria-label="Loading chat history">
      {rows.map((row, i) => (
        <div key={i} className={`flex ${row.side === "right" ? "justify-end" : "justify-start"}`}>
          <div
            className="flex flex-col gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-raised)]/35 p-3"
            style={{ width: row.width, maxWidth: "72%" }}
          >
            {Array.from({ length: row.lines }).map((_, l) => (
              <Skeleton key={l} variant="text" width={l === row.lines - 1 ? "70%" : "100%"} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ChatHistoryNotice({
  variant,
  title,
  body,
  onRetry,
  onBack,
}: {
  variant: "empty" | "error";
  title: string;
  body: string;
  onRetry?: (() => void) | null;
  onBack?: (() => void) | null;
}) {
  const actions = onRetry || onBack ? (
    <>
      {onBack ? (
        <Button variant="ghost" size="sm" onClick={onBack}>
          Back to chats
        </Button>
      ) : null}
      {onRetry ? (
        <Button variant="primary" size="sm" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </>
  ) : undefined;

  return variant === "error" ? (
    <ErrorState
      className="mx-auto w-full max-w-sm"
      headline={title}
      subtitle={body}
      actions={actions}
    />
  ) : (
    <EmptyState
      className="mx-auto w-full max-w-sm"
      icon="ph:chats"
      headline={title}
      subtitle={body}
      actions={actions}
    />
  );
}

function FlowSessionTranscriptFallback({
  transcript,
  onRetry,
  onBack,
}: {
  transcript: string;
  onRetry?: (() => void) | null;
  onBack?: (() => void) | null;
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-raised)]/35 p-4 text-left">
      <div className="flex items-start gap-3">
        <Icon name="ph:flow-arrow" width={20} className="mt-0.5 shrink-0 text-[var(--text-muted)]" />
        <div className="min-w-0 flex-1">
          <p className="text-[length:var(--text-base)] font-semibold text-[var(--text-primary)]">Flow session output</p>
          <p className="mt-1 max-w-[68ch] text-[length:var(--text-sm)] leading-[1.5] text-[var(--text-muted)]">
            This flow session has no saved chat transcript yet, so CovenCave is showing the flow output instead.
          </p>
        </div>
        {(onRetry || onBack) && (
          <div className="flex shrink-0 gap-2">
            {onBack && (
              <button
                type="button"
                className="cave-btn cave-btn--ghost cave-btn--sm"
                onClick={onBack}
              >
                Back
              </button>
            )}
            {onRetry && (
              <button
                type="button"
                className="cave-btn cave-btn--primary cave-btn--sm"
                onClick={onRetry}
              >
                Retry
              </button>
            )}
          </div>
        )}
      </div>
      <pre className="mt-4 max-h-[min(58vh,640px)] overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-base)]/45 p-4 font-mono text-[length:var(--text-sm)] leading-relaxed text-[var(--text-primary)]">{transcript}</pre>
    </div>
  );
}

/** Configured selections for compose/launch UI; never a served-model report. */
function visibleModelId(model: string | null | undefined, harness: string | null | undefined): string | null {
  const trimmed = model?.trim();
  if (!trimmed || isSyntheticLocalModel(trimmed, harness)) return null;
  return trimmed;
}

/** Exact IDs distinguish providers, deployments, versions, and aliases. */
function responseModelLabel(model: string): string {
  return model;
}

type MetaLineState = "complete" | "streaming" | "failed" | "offline";

function metaLineState(args: {
  busy: boolean;
  lifecycle: ChatTurnLifecycle | null;
  error: boolean;
  daemonRunning: boolean | undefined;
}): MetaLineState {
  if (args.daemonRunning === false) return "offline";
  if (args.lifecycle === "failed" || args.error) return "failed";
  if (args.busy || args.lifecycle === "queued" || args.lifecycle === "connecting" || args.lifecycle === "streaming" || args.lifecycle === "tooling") return "streaming";
  return "complete";
}

/** A directory segment renders with a folder icon (the runtime IS the working
 *  directory — see formatRuntime); plain strings render as text. */
type MetaSegment = string | { dir: { label: string; title: string } } | { unverified: string };

function metaLineSegments(args: {
  state: MetaLineState;
  lifecycle: ChatTurnLifecycle | null;
  harness?: string;
  model?: string;
  /** What the runtime did not report; one "unverified" segment stands for all of it (#5953). */
  identityGaps?: string[];
  runtime?: string | null;
  projectRoot?: string | null;
  durationMs?: number;
  usage?: TurnUsage;
  costUsd?: number;
}): MetaSegment[] {
  const segs: MetaSegment[] = [
    ...(args.harness ? [args.harness] : []),
    ...(args.model ? [responseModelLabel(args.model)] : []),
    ...(args.identityGaps?.length ? [{ unverified: args.identityGaps.join(" · ") }] : []),
  ];
  // The runtime is the cwd; fall back to the project root so a directory shows
  // even before the first turn records runtime metadata. No dishonest "model:"
  // / "runtime:" labels — the harness and agent profile read bare, the cwd
  // reads as a folder.
  const runtime = formatRuntime(args.runtime) ?? formatRuntime(args.projectRoot ? `local:${args.projectRoot}` : null);
  // cave-dkdev: the state words that used to terminate each of these branches
  // — "daemon offline", "failed", "connecting…", "using tools…", "writing…" —
  // are gone. They were the header's THIRD account of the same fact: the row
  // already carries a status pill, and the band below it counts steps, so a
  // single run narrated itself in three voices that could visibly disagree
  // ("connecting…" over "28 done" over "elapsed 1m 33s"). Status belongs to
  // the pill; these segments are provenance only — model, cwd, cost.
  if (args.state === "offline") {
    // The remedy still renders inline: MetaLine appends its own Start-daemon
    // action after the segments, so the notice never points at chrome that may
    // not be visible (the banner can be dismissed or scrolled away) (cave-5qmm).
  } else if (args.state === "failed") {
    if (runtime) segs.push({ dir: runtime });
  } else if (args.state === "streaming") {
    if (runtime) segs.push({ dir: runtime });
    // CHAT-D3-06: the "· 14s" ticker + esc hint tail is rendered by MetaLine
    // itself so the ticking elapsed can live in an aria-hidden span — keeping
    // the per-second rewrite out of the role="status" live region.
  } else {
    if (runtime) segs.push({ dir: runtime });
    const dur = fmtDuration(args.durationMs);
    if (dur) segs.push(dur);
    // CHAT-D12-02: "… · 7s · 12.4k tok · $0.08" — absent when the harness
    // emitted no usage (e.g. the OpenClaw bridge).
    const usage = usageSummary(args.usage, args.costUsd);
    if (usage) segs.push(usage);
  }
  return segs;
}

/** One-line provenance peek for a settled assistant turn — model · cwd ·
 *  duration · tokens · cost. These are the same facts the header MetaLine shows
 *  for the LATEST turn, assembled here for an arbitrary turn so they can hang
 *  off a per-turn hover affordance — older turns become inspectable without a
 *  trip through the debug pane. Uses the full cwd path (not the truncated
 *  label) since it lands in a title tooltip. Missing identity is explicit. */
function turnMetaPeekTitle(turn: Turn): string | null {
  const parts: string[] = [];
  const identity = responseMetadataIdentity(turn.responseMetadata);
  parts.push(identity ? `${identity.harness}${identity.version ? ` ${identity.version}` : " · Version not reported"}` : "Runtime not recorded");
  const model = responseMetadataModel(turn.responseMetadata);
  parts.push(model ?? "Model not reported");
  const runtime = formatRuntime(turn.responseMetadata?.runtime ?? null);
  if (runtime) parts.push(runtime.title);
  const dur = fmtDuration(turn.durationMs);
  if (dur) parts.push(dur);
  const usage = usageSummary(turn.usage, turn.costUsd);
  if (usage) parts.push(usage);
  return parts.length ? parts.join(" · ") : null;
}

/** Keep offline recovery in reach even when the shell banner was dismissed.
 * Setup checks prerequisites and reports start failures with recovery guidance. */
function MetaLineStartDaemon() {
  const { openSetup, setupHost } = useSetupOpener("banner");
  return (
    <>
      <Button
        variant="secondary"
        size="xs"
        leadingIcon="ph:gear-six"
        className="cave-chat-meta-setup"
        onClick={openSetup}
      >
        Open setup
      </Button>
      {setupHost}
    </>
  );
}

function MetaLineElapsed({ since }: { since: string }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = new Date(since).getTime();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [since]);
  return (
    <span aria-hidden="true" className="cave-chat-meta-line__elapsed">{` · ${elapsed}s`}</span>
  );
}

function ComposerContextMeter({ usage, model }: { usage?: TurnUsage; model?: string }) {
  const meter = computeContextMeter(usage, model);
  if (!meter) return null;
  const title = `Context ${meter.percent}% full — ${meter.usedTokens.toLocaleString()} of ${meter.windowTokens.toLocaleString()} tokens${meter.known ? "" : " (window size estimated)"}`;
  return (
    <span className="cave-composer-context-meter" data-level={meter.level} title={title}>
      <meter className="cave-composer-context-meter__track" aria-label={title} min={0} max={100} value={meter.percent}>
        {meter.percent}%
      </meter>
      <span>{`Context ${meter.known ? "" : "≈"}${meter.percent}%`}</span>
    </span>
  );
}

function UsagePlanChip({ usagePlan }: { usagePlan: ChatUsagePlanSnapshot | null }) {
  // Ultra-minimal header: an "unconfigured" plan is the common, uninformative
  // case — suppress the "No plan limits" chip entirely and only surface the
  // plan when there's an actual limit/usage (or a degraded "unavailable").
  if (!usagePlan || usagePlan.availability === "unconfigured") return null;
  const summary = formatChatUsagePlanSummary(usagePlan);
  if (!summary) return null;
  return (
    <span
      className="cave-chat-meta-line__usage-plan inline-flex items-center gap-1"
      title={chatUsagePlanTooltip(usagePlan) ?? undefined}
    >
      {" · "}
      <Icon name="ph:chart-bar-bold" width={11} aria-hidden />
      <span>{summary}</span>
    </span>
  );
}

/** Single header row: title and quiet provenance, with one status pill
 *  carrying the response state and transport indicator. */
function MetaLine({
  session,
  taskTitle,
  hasResponse,
  checkingHistory,
  historyDenied,
  linkedContext,
  busy,
  lifecycle,
  pendingSince,
  error,
  daemonRunning,
  durationMs,
  usage,
  costUsd,
  usagePlan,
  responseMetadata,
  familiar,
  projectRoot,
  onSessionsChanged,
  generateTitle,
  readOnly = false,
  children,
}: {
  session: SessionRow | null;
  taskTitle?: string;
  hasResponse: boolean;
  checkingHistory: boolean;
  historyDenied: boolean;
  linkedContext: ChatLinkedContext | null;
  busy: boolean;
  lifecycle: ChatTurnLifecycle | null;
  /** createdAt of the in-flight assistant turn — start of the elapsed ticker. */
  pendingSince?: string | null;
  error: boolean;
  daemonRunning: boolean | undefined;
  durationMs: number | undefined;
  usage?: TurnUsage;
  costUsd?: number;
  usagePlan: ChatUsagePlanSnapshot | null;
  responseMetadata?: ChatResponseMetadata;
  familiar: Familiar;
  projectRoot?: string;
  onSessionsChanged?: () => void;
  /** Derives a title from the live transcript for the title row's sparkle. */
  generateTitle?: () => string | null;
  readOnly?: boolean;
  /** Supplemental activity shares the metadata row outside its live region. */
  children?: React.ReactNode;
}) {
  const showRunning = busy || (checkingHistory && session?.status === "running");
  const state = metaLineState({ busy: showRunning, lifecycle, error, daemonRunning });
  // The pill speaks the list's five-state vocabulary; `state` above stays the
  // four-way presentation key for provenance and recovery actions. Both read
  // the same lifecycle, and the pill is what the user is told.
  const sessionState = chatSessionStateFromLifecycle({ lifecycle, busy: showRunning, error, daemonRunning });
  // Session-settle flare (cave-q06w): the summoning bloom fires when a LONG
  // run settles — the case where the user context-switched away and the
  // completion is an event. Short replies are their own feedback, so a
  // significance floor (SETTLE_MIN_RUN_MS) plus a global per-kind cooldown
  // keep parallel familiars from strobing. Visual-only: this row is already
  // role=status/aria-live, so AT hears the settle regardless; celebrations
  // off stills the bloom without touching the announcement.
  const [settleFlare, setSettleFlare] = useState(false);
  const prevStateRef = useRef(state);
  useEffect(() => {
    const prev = prevStateRef.current;
    prevStateRef.current = state;
    if (prev !== "streaming" || state !== "complete") return;
    if ((durationMs ?? 0) < SETTLE_MIN_RUN_MS) return;
    if (!readCelebrationsEnabled() || !shouldFlare("session-settle")) return;
    setSettleFlare(true);
    window.setTimeout(() => setSettleFlare(false), 900);
  }, [state, durationMs]);
  // Resolve once: the effective model id drives both the meta segments and the
  // context meter (the meter needs the model to size the window).
  const identity = responseMetadataIdentity(responseMetadata);
  const metaModel = identity?.model ?? undefined;
  const metaHarness = identity ? `${identity.harness}${identity.version ? ` ${identity.version}` : ""}` : undefined;
  // The runtime's unreported identity reads as one muted "unverified" marker,
  // with the gaps named on hover (#5953). The facts stay honest; two spelled-out
  // gap phrases were the loudest part of a settled header.
  const identityGaps = runtimeIdentityGaps(identity);
  // Historical diagnostics describe a response, never the selection for an
  // unsent message. Keep first-run settings in the composer until a run exists.
  const segments = hasResponse ? metaLineSegments({
    state,
    lifecycle,
    harness: metaHarness,
    model: metaModel,
    identityGaps,
    runtime: responseMetadata?.runtime ?? session?.runtime,
    projectRoot: session?.project_root ?? projectRoot,
    durationMs,
    usage,
    costUsd,
  }) : [];
  // Settled headers keep runtime and model visible in the identity line;
  // the hover cluster carries directory, duration, and usage only.
  const identitySegmentCount = (metaHarness ? 1 : 0) + (metaModel ? 1 : 0) + (identityGaps.length ? 1 : 0);
  const provenanceSegments =
    state === "complete"
      ? segments.slice(identitySegmentCount)
      : segments;
  const task = linkedContext?.task ?? null;
  // Same defense-in-depth override as the old headline row: hide a raw
  // "Task context: …" seed prompt that leaked through as the title.
  const titleOverride =
    session && task && (session.title ?? "").startsWith("Task context:")
      ? `Task: ${task.title}`
      : null;
  if (taskTitle && state !== "streaming") {
    return (
      <div className="cave-chat-meta-line">
        {session && (titleOverride ?? session.title) !== taskTitle ? (
          <ChatTitleEditable session={session} displayTitleOverride={titleOverride} onSessionsChanged={onSessionsChanged} generateTitle={generateTitle} readOnly={readOnly} />
        ) : null}
        {children}
      </div>
    );
  }
  return (
    // The live region is the META SPAN, not this row. It used to be the row
    // itself, which meant every interactive control on the header — the
    // actions cluster, and now the inline pickers — sat inside an aria-live
    // region and got re-announced on each lifecycle tick. Narrowing it to the
    // text that actually changes keeps the announcements and takes the
    // controls out of them (cave-fh9so).
    <div className={`cave-chat-meta-line cave-chat-meta-line--${state}${settleFlare ? " cave-chat-meta-line--reward" : ""}`} data-lifecycle={state}>
      {/* The familiar spans the title and metadata rows. */}
      <span className="cave-chat-header-avatar" aria-hidden="true">
        <FamiliarIcon familiar={familiar} size={session || hasResponse ? "lg" : "sm"} />
      </span>
      {session && (!taskTitle || (titleOverride ?? session.title) !== taskTitle) ? (
        <ChatTitleEditable
          session={session}
          displayTitleOverride={titleOverride}
          onSessionsChanged={onSessionsChanged}
          generateTitle={generateTitle}
          readOnly={readOnly}
        />
      ) : null}
      <div className="cave-chat-meta-line__details">
        <span className="cave-chat-meta-line__meta focus-ring-inset" title={metaModel ?? undefined} role="status" aria-live="polite" tabIndex={0}>
      {/* One status, stated once (cave-dkdev). The same <SessionStatusPill>
          the Sessions list renders, so a chat reads identically whether you
          are looking at it or looking for it. Transport ("connecting",
          "reconnecting") rides the pill's dot rather than taking the label,
          because it describes the wire and not the work — a connecting
          session is running, and "connecting" is not an outcome a run can
          finish in. A brand-new chat with nothing to report shows nothing. */}
      {!historyDenied && state === "offline" ? (
        <>
          {!session && <span className="cave-chat-meta-line__identity">{familiar.display_name}</span>}
          <span className="cave-chat-meta-line__offline"><Icon name="ph:plugs" width={12} aria-hidden />Server offline</span>
        </>
      ) : !historyDenied && ((session && !checkingHistory) || state !== "complete") ? (
        <SessionStatusPill
          className="shrink-0"
          status={sessionState.key}
          transport={sessionState.transport}
        />
      ) : null}
          {/* Chat-revamp 1b: the settled header can reveal a quiet identity line
              — "<familiar> · <model> · <branch>" — while the heavier provenance
              (cwd · duration · tokens · cost + meters) stays in the adjacent
              reveal-on-hover cluster, so nothing is deleted, just demoted.
              Streaming/failed/offline states keep their live meta. */}
          {state === "complete" ? (
            <span className="cave-chat-meta-line__identity">
              {familiar.display_name}
              {hasResponse && metaHarness ? ` · ${metaHarness}` : ""}
              {hasResponse && metaModel ? ` · ${responseModelLabel(metaModel)}` : ""}
              {hasResponse && identityGaps.length ? (
                <>
                  {" · "}
                  <span className="cave-chat-meta-line__unverified" title={identityGaps.join(" · ")}>unverified</span>
                </>
              ) : null}
            </span>
          ) : null}
          {/* Slim header (cave-xsq.3): when the turn has settled, the static
              provenance (model · runtime · dir · duration · usage · meters) is a
              quiet reveal-on-hover cluster so the settled header reads as just the
              conversation title — like ChatGPT. Live streaming state (elapsed,
              "esc to cancel") stays visible; provenance shows inline while
              streaming (no reveal class) so nothing is hidden mid-response. */}
          <span
            className={`cave-chat-meta-line__provenance${state === "complete" ? " reveal-on-hover" : ""}`}
          >
            {provenanceSegments.map((seg, i) => (
              <Fragment key={i}>
                {i > 0 || state === "complete" ? " · " : null}
                {typeof seg === "string" ? (
                  seg
                ) : "unverified" in seg ? (
                  <span className="cave-chat-meta-line__unverified" title={seg.unverified}>unverified</span>
                ) : (
                  <span className="cave-chat-meta-line__dir" title={seg.dir.title}>
                    <Icon name="ph:folder" width={11} aria-hidden />
                    {seg.dir.label}
                  </span>
                )}
              </Fragment>
            ))}
            {state === "complete" ? <UsagePlanChip usagePlan={usagePlan} /> : null}
          </span>
          {state === "streaming" && pendingSince ? <MetaLineElapsed since={pendingSince} /> : null}
          {state === "streaming" ? " · esc to cancel" : null}
        </span>
        {state === "offline" ? <MetaLineStartDaemon /> : null}
        {children}
      </div>
    </div>
  );
}

// Compact, always-visible linked-task chip for the mobile chat header. The
// task tied to this chat used to live only inside the kebab context menu; on
// mobile it now rides directly in the info header so the affiliation is
// visible without opening a menu. Tapping opens the task on the board.
function MobileHeaderTask({
  task,
  onOpenTask,
}: {
  task: NonNullable<ChatLinkedContext["task"]>;
  onOpenTask?: (cardId: string) => void;
}) {
  const inner = (
    <>
      <Icon name="ph:kanban" width={12} className="cave-mobile-header-task__icon" aria-hidden />
      <span className="cave-mobile-header-task__title">{task.title}</span>
      <span className="cave-mobile-header-task__status">{task.status}</span>
      {onOpenTask ? (
        <Icon name="ph:arrow-square-out" width={11} className="cave-mobile-header-task__open" aria-hidden />
      ) : null}
    </>
  );
  return onOpenTask ? (
    <button
      type="button"
      className="cave-mobile-header-task"
      onClick={() => onOpenTask(task.id)}
      aria-label={`Open linked task: ${task.title}`}
    >
      {inner}
    </button>
  ) : (
    <div className="cave-mobile-header-task" role="note" aria-label={`Linked task: ${task.title}`}>
      {inner}
    </div>
  );
}

function MobileChatContextMenu({
  familiar,
  session,
  linkedContext,
  historyState,
  daemonRunning,
  projectRoot,
  onOpenDebug,
}: {
  familiar: Familiar;
  session: SessionRow | null;
  linkedContext: ChatLinkedContext | null;
  historyState: ChatHistoryState;
  daemonRunning?: boolean;
  projectRoot?: string;
  onOpenDebug?: () => void;
}) {
  const [showThinking, setShowThinking, preferenceReady] = useShowThinking();
  const { announce } = useAnnouncer();
  const github = linkedContext?.github ?? [];
  const repo = repoName(session?.project_root ?? projectRoot);
  const runtime = [
    familiar.harness,
    visibleModelId(familiar.model ?? undefined, familiar.harness ?? undefined),
    repo,
  ].filter(Boolean).join(" · ");

  return (
    <DisclosurePanel className="cave-mobile-context" summary="Context"
      triggerProps={{ className: "cave-mobile-context-trigger", "aria-label": "Open chat context" }}>
      <div className="cave-mobile-context-panel">
        <div className="cave-mobile-context-card">
          <div className="cave-mobile-context-kicker">Familiar</div>
          <div className="cave-mobile-context-title">{familiar.display_name}</div>
          <div className="cave-mobile-context-copy">{runtime || familiar.role}</div>
        </div>
        <div className="cave-mobile-context-grid">
          <span className="cave-mobile-context-chip">
            <Icon name={daemonRunning === false ? "ph:warning-circle" : "ph:check-circle"} width={13} aria-hidden />
            {daemonRunning === false ? "Daemon offline" : "Daemon ready"}
          </span>
          <span className="cave-mobile-context-chip">
            <Icon name="ph:clock" width={13} aria-hidden />
            {session?.status ?? historyState}
          </span>
        </div>
        {session && preferenceReady ? (
          <Switch
            checked={showThinking}
            onCheckedChange={(checked) => {
              setShowThinking(checked);
              announce(checked ? "Thinking expanded" : "Thinking collapsed");
            }}
            className="w-full justify-start"
          >
            Show thinking
          </Switch>
        ) : null}
        {onOpenDebug ? (
          <button type="button" className="cave-mobile-context-link" onClick={onOpenDebug}>
            <Icon name="ph:bug-bold" width={13} aria-hidden />
            <span className="min-w-0 flex-1 truncate">Debug session</span>
          </button>
        ) : null}
        {/* The linked task now rides in the mobile header (MobileHeaderTask),
            so it's intentionally not duplicated here. */}
        {github.length ? (
          <div className="cave-mobile-context-links">
            {github.slice(0, 3).map((item) => (
              <a
                key={item.id}
                href={item.url}
                className="cave-mobile-context-link"
                onClick={(event) => {
                  event.preventDefault();
                  openExternalUrl(item.url);
                }}
              >
                <Icon name={githubIcon(item.kind)} width={13} aria-hidden />
                <span className="min-w-0 flex-1 truncate">{githubLabel(item.kind)} · {item.repo}{item.number ? ` #${item.number}` : ""}</span>
                <Icon name="ph:arrow-square-out" width={12} aria-hidden />
              </a>
            ))}
          </div>
        ) : null}
      </div>
    </DisclosurePanel>
  );
}

/** Visual-viewport shrink beyond which the on-screen keyboard is up (#5529).
 *  Mobile browser toolbars move it by far less than a keyboard's height. */
const KEYBOARD_OPEN_THRESHOLD_PX = 120;

function MobileChatActionStrip({
  autoSelected,
  autoRunning,
  busy,
  canStop,
  canRetry,
  canAttach,
  hasSession,
  onAuto,
  onRetry,
  onStop,
  onSummarize,
  onAttach,
  onVoice,
}: {
  autoSelected: boolean;
  autoRunning: boolean;
  busy: boolean;
  canStop: boolean;
  canRetry: boolean;
  canAttach: boolean;
  hasSession: boolean;
  onAuto: () => void;
  onRetry: () => void;
  onStop: () => void;
  onSummarize: () => void;
  onAttach: () => void;
  onVoice: () => void;
}) {
  return (
    <div className="cave-mobile-action-strip" aria-label="Chat actions">
      <button
        type="button"
        onClick={onAuto}
        disabled={busy && !autoRunning}
        className="cave-mobile-action-chip cave-mobile-action-chip--auto focus-ring"
        aria-label={autoRunning ? "Check Auto mission status" : autoSelected ? "Leave Auto mode" : "Select Auto mode"}
        aria-pressed={autoSelected}
        data-auto-mode={autoSelected ? "true" : undefined}
        data-auto-running={autoRunning ? "true" : undefined}
      >
        <Icon name="ph:magic-wand-fill" width={13} aria-hidden />
        Auto
      </button>
      <button type="button" onClick={onRetry} disabled={!canRetry || busy} className="cave-mobile-action-chip">
        <Icon name="ph:arrow-clockwise" width={13} aria-hidden />
        Retry
      </button>
      <button type="button" onClick={onStop} disabled={!canStop} className="cave-mobile-action-chip">
        <Icon name="ph:x-bold" width={13} aria-hidden />
        Stop
      </button>
      <button type="button" onClick={onSummarize} disabled={busy} className="cave-mobile-action-chip">
        <Icon name="ph:magnifying-glass" width={13} aria-hidden />
        Summarize
      </button>
      <button
        type="button"
        onClick={onAttach}
        disabled={!canAttach || busy}
        className="cave-mobile-action-chip"
        title="Attach images, videos, or files"
      >
        <Icon name="ph:paperclip" width={13} aria-hidden />
        Attach
      </button>
      <button type="button" onClick={onVoice} disabled={!hasSession} className="cave-mobile-action-chip cave-mobile-action-chip--icon" aria-label="Start voice call">
        <Icon name="ph:phone" width={13} aria-hidden />
      </button>
    </div>
  );
}

async function chatBridgeFailureMessage(res: Response): Promise<string> {
  const base = `request failed (${res.status})`;
  let detail = "";
  try {
    const raw = (await res.text()).trim();
    if (raw) {
      try {
        const json = JSON.parse(raw) as { error?: unknown; message?: unknown; code?: unknown };
        detail =
          typeof json.error === "string"
            ? json.error
            : typeof json.message === "string"
              ? json.message
              : raw;
        if (typeof json.code === "string" && json.code && !detail.includes(json.code)) {
          detail = `${json.code}: ${detail}`;
        }
      } catch {
        detail = raw;
      }
    }
  } catch {
    // Keep the status-only fallback if the response body cannot be read.
  }
  return detail ? `${base}: ${detail}` : base;
}

function conciseStreamError(error: unknown, fallback: string): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  const message = raw.replace(/\s+/g, " ").trim() || fallback;
  return message.length > 240 ? `${message.slice(0, 237)}…` : message;
}

// ── ChatView ──────────────────────────────────────────────────────────────────

/** How long an access action waits for its pressed control to unmount before it stops returning focus. */
const ACCESS_FOCUS_RETURN_MS = 5000;

export const ChatView = forwardRef<ChatViewHandle, Props>(function ChatView(
  { familiar, taskTitle, sessionId, retryComposeId, initialRetryRuntimeHost, projectsRetryPassive = false, paneFocused, session, projectRoot, initialPrompt, initialDraft, initialModelOverride, autoSendInitialPrompt = false, initialPromptHandoffId = null, startNewConversation = false, initialAttachments, initialControls, origin, openFindQuery, openFindNonce, openVoiceNonce, openVoiceSessionId, daemonRunning, activeFamiliarId, familiars = [], sessions, composerDraftKey = DEFAULT_CHAT_COMPOSER_DRAFT_KEY, onPanePreview, composeInstance = 0, onComposeStarted, onSessionStarted, onVoiceSessionCreated, onVoiceSessionDiscarded, onSessionsChanged, onSessionsDeleted, onSessionRemoved, onBack, onSlashCommand, onOpenOnboarding, onOpenTask, onOpenUrl, onOpenPreview, onProjectRootChange },
  ref,
) {
  const firstUse = useFirstUse();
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
    if (paneFocused === false) {
      clearChatDebugState(debugToken);
      return;
    }
    publishChatDebugState(debugToken, { sessionId, session: session ?? null, familiar, turns });
  }, [debugToken, paneFocused, sessionId, session, familiar, turns]);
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
    if (paneFocused === false) return;
    const onDebugOpen = () => setDebugModalOpen(true);
    window.addEventListener("cave:debug-open", onDebugOpen);
    if (consumePendingDebugOpen()) setDebugModalOpen(true);
    return () => window.removeEventListener("cave:debug-open", onDebugOpen);
  }, [paneFocused]);

  const reflectOnThread = useCallback(async () => {
    if (!sessionId || reflecting || !reflectTranscript) return;
    setReflecting(true);
    setReflectError(null);
    try {
      // Generate the reflection client-side via the chat bridge — the daemon has
      // no LLM endpoint. Run it ephemerally (embed the transcript instead of
      // resuming the session) so it never appends a turn to the user's thread.
      const prompt = buildThreadReflectPrompt({ sessionId, transcript: reflectTranscript });
      const { text, error, sessionId: reviewSessionId } = await streamFamiliarText({
        familiarId: familiar.id,
        prompt,
        origin: "enhance",
      });
      if (error) throw new Error(error);
      const res = await fetch(`/api/familiars/${encodeURIComponent(familiar.id)}/self-report`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId,
          trigger: "manual",
          threadTitle: session?.title ?? familiar.display_name,
          payload: text,
          // The ephemeral review run files itself away once the report lands
          // (unless the report raised a CTA) — see the self-report route.
          ...(reviewSessionId ? { reviewSessionId } : {}),
        }),
      });
      const json = await res.json() as
        | { ok: true; report: ThreadSelfReport; archivedAt?: string }
        | { ok: false; error?: string };
      if (!json.ok) throw new Error(json.error ?? "reflection failed");
      setThreadSignalReport(json.report);
      // Chat settings can auto-archive a thread once its reflection lands
      // (archiveOnReflection); refresh the list so the row moves immediately.
      if (json.archivedAt) onSessionsChanged?.();
    } catch (err) {
      setReflectError(err instanceof Error ? err.message : "reflection failed");
    } finally {
      setReflecting(false);
    }
  }, [familiar.display_name, familiar.id, onSessionsChanged, reflectTranscript, reflecting, session?.title, sessionId]);

  const autoReflectOnThread = useCallback(async (targetSessionId: string) => {
    if (!familiar.autoSelfReport || !reflectTranscript) return;
    try {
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
    } catch {
      /* Auto self-report is best-effort and intentionally silent. */
    }
  }, [familiar.autoSelfReport, familiar.display_name, familiar.id, onSessionsChanged, reflectTranscript, session?.title]);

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
    // The first painted view of a thread is its baseline (#5637): opening a
    // mature chat is not the thread reaching its checkpoint.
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
  autoMissionRef.current = autoMission;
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
  const [modelState, setModelState] = useState<ChatModelState | null>(null);
  const [modelCapabilities, setModelCapabilities] = useState<readonly ModelControlCapability[]>([]);
  const [modelControls, setModelControls] = useState<ModelControlValues>({});
  // Send paths need the model selection synchronously. React state alone can
  // still expose the previous render between a picker action and its PATCH.
  const modelStateRef = useRef<ChatModelState | null>(null);
  const modelStateRequestRef = useRef(0);
  const modelSelectionRevisionRef = useRef(0);
  const modelMutationQueueRef = useRef(createModelSelectionMutationQueue());
  const pendingModelOverrideRef = useRef<string | undefined>(undefined);
  const pendingModelScopeRef = useRef<"next-message" | "session" | "runtime-default" | undefined>(undefined);
  const runtimeMutationRef = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    pendingModelOverrideRef.current = undefined;
    pendingModelScopeRef.current = undefined;
    runtimeMutationRef.current = null;
  }, [familiar.id, sessionId]);
  const [usagePlan, setUsagePlan] = useState<ChatUsagePlanSnapshot | null>(null);
  // "Save as default" (Chat.dc.html 2b): pins the current project so a
  // brand-new chat stops inferring it from the most recent chat. Project only —
  // An explicit draft choice takes precedence over this familiar’s saved default.
  const { defaultId, setDefault } = useFamiliarProjectPreferences(familiar.id);

  const [thinkingEffort, setThinkingEffort] = useState<ComposerThinkingEffort>(() => readChatComposerPrefs(typeof window === "undefined" ? null : window.localStorage).thinkingEffort);
  const [responseSpeed, setResponseSpeed] = useState<ComposerResponseSpeed>(() => readChatComposerPrefs(typeof window === "undefined" ? null : window.localStorage).responseSpeed);
  const [permissionMode, setPermissionMode] = useState<CommandPermissionMode>(() => {
    const reviewed = !sessionId ? initialControls?.permissionMode : undefined;
    return reviewed === "read" || reviewed === "full" ? reviewed : readChatAccess(typeof window === "undefined" ? null : window.localStorage, sessionId);
  });
  // Per-chat Access chosen from an in-place action (#6445). The composer's
  // Access menu stays the shared default; these override it for one chat, so
  // leaving Explore here never widens access in every other chat.
  const [draftAccessOverride, setDraftAccessOverride] = useState<CommandPermissionMode | null>(null);
  const [storedAccessOverride, setStoredAccessOverride] = useState<{ sessionId: string; mode: CommandPermissionMode } | null>(null);
  const chatAccessOverride = sessionId
    ? (storedAccessOverride?.sessionId === sessionId ? storedAccessOverride.mode : null)
    : draftAccessOverride;
  const effectivePermissionMode: CommandPermissionMode = chatAccessOverride ?? permissionMode;
  /** The server's view of Build for this chat (null = not reported; the send route decides). */
  const [buildAccess, setBuildAccess] = useState<ChatBuildAccess | null>(null);
  /** The last refusal Chat can answer with an access action. */
  const [accessRefusal, setAccessRefusal] = useState<{ code: AccessRefusalCode; requested: CommandPermissionMode } | null>(null);
  /** A grant made from Chat that Undo can restore. */
  const [grantUndo, setGrantUndo] = useState<ChatGrantUndo | null>(null);
  const [accessActionBusy, setAccessActionBusy] = useState(false);
  /** A draft chat's access, carried onto the session its first turn mints. */
  const pendingDraftAccessRef = useRef<CommandPermissionMode | null>(null);
  /** This chat's Access before a grant from Chat switched it to Build; Undo restores it. */
  const priorChatAccessRef = useRef<CommandPermissionMode | null>(null);
  /** The session this draft's own turn just minted: the same chat, so its grant Undo stays. */
  const grantUndoCarryRef = useRef<string | null>(null);
  useEffect(() => {
    if (sessionId || !initialControls?.permissionMode) setPermissionMode(bindChatAccess(window.localStorage, sessionId));
    return subscribeChatAccess(sessionId, () => {
      setPermissionMode(readChatAccess(window.localStorage, sessionId));
      // A pick of the shared default (Access menu or the guide's access review)
      // ends an unsent chat's in-place override, so a draft switched to Build
      // never outlives a newer Read-only choice (#6445).
      if (!sessionId) {
        setDraftAccessOverride(null);
        pendingDraftAccessRef.current = null;
      }
    });
  }, [sessionId, initialControls?.permissionMode]);
  useEffect(() => {
    setAccessRefusal(null);
    const carried = sessionId !== null && grantUndoCarryRef.current === sessionId;
    grantUndoCarryRef.current = null;
    if (!carried) setGrantUndo(null);
    if (!sessionId) {
      setDraftAccessOverride(null);
      setStoredAccessOverride(null);
      pendingDraftAccessRef.current = null;
      return;
    }
    const stored = readChatAccessOverride(typeof window === "undefined" ? null : window.localStorage, sessionId);
    setStoredAccessOverride(stored ? { sessionId, mode: stored } : null);
  }, [sessionId]);
  // Composer Host chip: null = auto — the conversation's recorded host, else
  // the familiar's own runtime binding. Only an explicit pick rides the send
  // body (deliberately per-session, not a sticky global pref: a forgotten
  // sticky remote host would silently run every new chat elsewhere).
  const [runtimeHost, setRuntimeHost] = useState<string | null>(() => initialRetryRuntimeHost !== undefined ? initialRetryRuntimeHost : initialControls?.runtimeHost ?? null);
  const sessionRuntimeHost = useMemo(() => {
    const parsed = parseConversationRuntime(session?.runtime);
    return parsed?.kind === "ssh" ? parsed.host : null;
  }, [session?.runtime]);
  const composerHostValue = runtimeHost ?? sessionRuntimeHost ?? LOCAL_HOST_ID;
  const [projectIdDraft, setProjectIdDraft] = useState<string | null>(null);
  const draftPromotionRef = useRef<string | null>(null);
  const draftTarget = JSON.stringify([familiar.id, sessionId, projectRoot ?? null]);
  const [previousDraftTarget, setPreviousDraftTarget] = useState(draftTarget);
  if (previousDraftTarget !== draftTarget) {
    setPreviousDraftTarget(draftTarget);
    if (!sessionId || draftPromotionRef.current !== sessionId) {
      setProjectIdDraft(null);
      setRuntimeHost(null);
    }
  }
  // Resolve the execution root before assigning draft ownership. Project IDs
  // and picker defaults must not create a second slot for the same folder.
  const {
    projects: scopedProjects,
    loading: projectsLoading,
    error: projectsError,
    loadedSuccessfully: projectsLoadedSuccessfully,
    createProject,
    createProjectOrThrow,
    confirmRoot,
    reload: reloadProjects,
  } = useProjects({ familiarId: familiar.id });
  const projects = useMemo(
    () => scopedProjects.filter((project) => project.access !== undefined),
    [scopedProjects],
  );
  const projectSelection = resolveChatProjectSelection({
    draftId: projectIdDraft,
    hasSession: Boolean(sessionId),
    sessionUsesWorkspace: session?.noProject,
    sessionProjectRoot: session?.project_root,
    fallbackProjectRoot: projectRoot,
    taskProjectId: linkedContext?.task?.projectId,
    taskCwd: linkedContext?.task?.cwd,
    defaultProjectId: defaultId,
    familiarId: familiar.id,
    projects,
  });
  const resolvedProjectId = projectSelection.projectId;
  const selectedProject = projectSelection.project;
  // Worktree roots remain distinct from their registered parent project.
  const explicitNoProject = Boolean(sessionId && session?.noProject) && resolvedProjectId === NO_PROJECT_ID && !projectSelection.unregisteredRoot;
  const activeProjectRoot = explicitNoProject ? "" : projectSelection.unregisteredRoot ?? selectedProject?.root ?? session?.project_root ?? projectRoot ?? "";
  const freezeComposeContext = useCallback(() => {
    // Keep the submitted context while the new session row is loading.
    // Do not pin a worktree's parent ID: that would replace its execution root.
    if (!sessionId && projectIdDraft === null && selectedProject && !projectSelection.unregisteredRoot) {
      setProjectIdDraft(selectedProject.id);
    }
    onComposeStarted?.();
  }, [sessionId, projectIdDraft, selectedProject, projectSelection.unregisteredRoot, onComposeStarted]);
  const scopedDraftKey = chatComposerDraftKey(composerDraftKey, {
    familiarId: familiar.id,
    sessionId,
    project: activeProjectRoot,
    host: composerHostValue,
  });
  const { value: input, setValue: setInput, clearNow: clearDraft, transferTo: transferDraft } =
    useComposerDraft(scopedDraftKey, COMPOSER_DRAFT_WRITE_DELAY_MS);
  // Earlier versions stored new workspace drafts under an empty project root.
  // Only the same actor, pane and host can recover one into its real workspace.
  useEffect(() => {
    if (sessionId || input || !selectedProject?.workspaceFamiliarIds?.includes(familiar.id) || !activeProjectRoot) return;
    const previousKey = chatComposerDraftKey(composerDraftKey, { familiarId: familiar.id, sessionId: null, project: "", host: composerHostValue });
    const previous = readComposerDraft(previousKey);
    if (!previous || readComposerDraft(scopedDraftKey)) return;
    writeComposerDraft(scopedDraftKey, previous);
    if (readComposerDraft(scopedDraftKey) === previous) {
      setInput(previous);
      writeComposerDraft(previousKey, "");
    }
  }, [sessionId, input, selectedProject, familiar.id, activeProjectRoot, composerDraftKey, composerHostValue, scopedDraftKey, setInput]);
  const paneExcerpt = onPanePreview ? input.trimStart().slice(0, 96).replace(/\s+/g, " ") : "";
  useEffect(() => {
    if (!onPanePreview) return;
    const timer = window.setTimeout(() => onPanePreview(composerDraftKey, paneExcerpt), 180);
    return () => window.clearTimeout(timer);
  }, [composerDraftKey, paneExcerpt, onPanePreview]);
  const currentDraftKeyRef = useRef(scopedDraftKey);
  currentDraftKeyRef.current = scopedDraftKey;
  const promoteDraft = useCallback((newSessionId: string) => {
    draftPromotionRef.current = newSessionId;
    transferDraft(chatComposerDraftKey(composerDraftKey, {
      familiarId: familiar.id, sessionId: newSessionId, project: "", host: "",
    }));
  }, [composerDraftKey, familiar.id, transferDraft]);
  // Old drafts have no recorded recipient. Recover only on an explicit action.
  const [legacyDraft, setLegacyDraft] = useState(() => readComposerDraft(composerDraftKey));
  const [legacyHomeDraft, setLegacyHomeDraft] = useState(() => readComposerDraft(LEGACY_HOME_DRAFT_KEY));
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
  // Debug context for the inline error strip below the chat: which turn failed
  // and an optional machine code. `seq` increments per occurrence so the strip
  // re-expands its detail every time a *new* error fires (not just the first).
  const [debugError, setDebugError] = useState<{ seq: number; turnId?: string; code?: string; harness?: string; model?: string | null; localRefusal?: LocalCodexRefusalCode } | null>(null);
  const debugErrorSeqRef = useRef(0);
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
  }, []);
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
  const projectLaunchRef = useRef({
    ready: false,
    root: "",
    message: "Choose a project this familiar can access before starting chat.",
  });
  useEffect(() => {
    familiarIdRef.current = familiar.id;
  }, [familiar.id]);
  // Voice call entry point: mid-session opens the overlay directly;
  // pre-session (voice new-chat) creates the conversation first, then the
  // router promotes it and re-enters through the openVoiceNonce effect.
  const openVoiceCall = useCallback(async () => {
    if (!firstUse.ensureIntroduction()) return;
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
    // Pre-session only: a first send flips busy=true before its `session`
    // event promotes sessionId (mid-session calls already returned above,
    // so they stay available while busy). A phone click in that gap would
    // mint a second, unrelated session — the null-guarded promotion effect
    // would then swap this view onto it mid-stream, wiping the in-flight
    // reply.
    if (busy) return;
    if (voiceCallPending) return;
    freezeComposeContext();
    setVoiceCallPending(true);
    try {
      const requestedFamiliarId = familiar.id;
      const result = await startVoiceConversation(requestedFamiliarId, launch.root);
      // The familiar may have changed while the mint was in flight. Promoting
      // a session minted for the OLD familiar onto the view now showing a
      // DIFFERENT one would silently swap them, so bail on both outcomes —
      // don't promote, and don't announce a failure for a flow the user
      // already left.
      if (familiarIdRef.current !== requestedFamiliarId) return;
      if (currentDraftKeyRef.current !== scopedDraftKey) return;
      if (!result.ok) {
        announce(voiceChatStartErrorMessage(result.error), "assertive");
        return;
      }
      promoteDraft(result.sessionId);
      onVoiceSessionCreated?.(result.sessionId, launch.root);
    } finally {
      setVoiceCallPending(false);
    }
  }, [firstUse, sessionId, busy, voiceCallPending, familiar.id, scopedDraftKey, announce, freezeComposeContext, onVoiceSessionCreated, promoteDraft, raiseDebugError]);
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
  expandedAvatarTurnIdRef.current = expandedAvatarTurnId;
  // Two-step delete via the header trash button: it opens a confirm popover and
  // only the explicit Delete commits (HeaderDeleteButton owns the armed state).
  const [deleting, setDeleting] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const currentNewSessionDefaults = {
    projectId: resolvedProjectId === NO_PROJECT_ID ? null : resolvedProjectId,
  };
  const defaultsAlreadySaved = newSessionDefaultsMatch({ projectId: defaultFamiliarProject(projects, familiar.id, defaultId)?.id ?? null }, currentNewSessionDefaults);
  const saveNewSessionDefaults = useCallback(() => {
    const next = { projectId: resolvedProjectId === NO_PROJECT_ID ? null : resolvedProjectId };
    setDefault(next.projectId);
  }, [resolvedProjectId, setDefault]);

  // ── Code reading (cave-f6mu9) ─────────────────────────────────────────────
  // A code block in the transcript is a claim about a file; the inspector is
  // where the reader checks it against the working tree and carries lines back
  // into the reply. State lives here because the panel outlives the block that
  // opened it — scrolling the transcript must not close what you're reading.
  const [readingTarget, setReadingTarget] = useState<CodeReadingTarget | null>(null);
  const [readingPin, setReadingPin] = useState<InspectorPin>(DEFAULT_CODE_READING_PIN);
  // localStorage is unavailable during SSR, so the stored pin is adopted after
  // mount rather than read during render (which would hydrate-mismatch).
  useEffect(() => {
    setReadingPin(readCodeReadingPin(familiar.id));
  }, [familiar.id]);
  const changeReadingPin = useCallback(
    (pin: InspectorPin) => {
      setReadingPin(pin);
      writeCodeReadingPin(pin, familiar.id);
    },
    [familiar.id],
  );
  const codeReading = useMemo<CodeReading>(
    () => ({
      projectRoot: activeProjectRoot || null,
      onRead: (request) =>
        setReadingTarget({
          ...request,
          origin: {
            sessionTitle: session?.title ?? null,
            familiar: familiar.display_name,
            messageIndex: null,
          },
        }),
    }),
    [activeProjectRoot, familiar.display_name, session?.title],
  );

  const projectLaunchReady = explicitNoProject || (
    projectsLoadedSuccessfully &&
    !projectsLoading &&
    !projectsError &&
    selectedProject?.access !== undefined &&
    Boolean(activeProjectRoot));
  const projectLaunchMessage = projectsLoading
    ? "Checking project access…"
    : projectsError
      ? "Projects are unavailable. Retry before starting chat."
      : !projectsLoadedSuccessfully
        ? "Checking project access…"
        : projects.length === 0
          ? "Add a project this familiar can access before starting chat."
          : "Choose a project this familiar can access before starting chat.";
  projectLaunchRef.current = {
    ready: projectLaunchReady,
    root: activeProjectRoot,
    message: projectLaunchMessage,
  };
  // Only an accessible, current-scope project root may ride a request.
  const requestProjectRoot = projectLaunchReady ? activeProjectRoot : "";
  // Shared add-project flow for the overflow menu: register + grant in one
  // click, then make the new project this chat's next-send selection.
  const overflowAddProject = useAddProjectFlow({
    familiarId: familiar?.id ?? null,
    createProject,
    createProjectOrThrow,
    projects,
    onAdded: (newProjectId) => {
      setProjectIdDraft(newProjectId);
      reloadProjects();
    },
  });
  // In-place registration for ad-hoc chat homes (spec 2026-07-24): a chat
  // running in an unregistered folder — not a project worktree, not a
  // familiar workspace — can be promoted to a registered project without
  // re-browsing to it. Pure eligibility lives in project-setup-offer.ts.
  const setupCandidateRoot = projectSetupCandidateRoot(projectSelection, projects);
  const [projectSetupRoot, setProjectSetupRoot] = useState<string | null>(null);
  // Default dismissed until the per-root localStorage read says otherwise, so
  // the banner never flashes for an already-dismissed folder.
  const [setupBannerDismissed, setSetupBannerDismissed] = useState(true);
  useEffect(() => {
    if (!setupCandidateRoot) {
      setSetupBannerDismissed(true);
      return;
    }
    try {
      setSetupBannerDismissed(
        localStorage.getItem(projectSetupDismissKey(setupCandidateRoot)) === "1",
      );
    } catch {
      setSetupBannerDismissed(true);
    }
  }, [setupCandidateRoot]);
  const dismissSetupBanner = () => {
    if (setupCandidateRoot) {
      try {
        localStorage.setItem(projectSetupDismissKey(setupCandidateRoot), "1");
      } catch {
        /* banner-only state — session dismissal still applies */
      }
    }
    setSetupBannerDismissed(true);
  };
  useEffect(() => {
    onProjectRootChange?.(
      activeProjectRoot || null,
      composerHostValue === LOCAL_HOST_ID ? null : composerHostValue,
    );
  }, [activeProjectRoot, composerHostValue, onProjectRootChange]);
  const currentSessionRef = useRef<string | null>(sessionId);
  /** Set this chat's Access; null returns it to the shared composer default (#6445). */
  function setChatAccess(mode: CommandPermissionMode | null) {
    const target = currentSessionRef.current ?? sessionId;
    if (target) {
      writeChatAccessOverride(typeof window === "undefined" ? null : window.localStorage, target, mode);
      setStoredAccessOverride(mode ? { sessionId: target, mode } : null);
    }
    if (!sessionId) {
      setDraftAccessOverride(mode);
      pendingDraftAccessRef.current = mode;
    }
  }
  /** A draft chat's Access, and any grant Undo, follow it onto the session its first turn mints. */
  function adoptDraftAccess(newSessionId: string) {
    grantUndoCarryRef.current = newSessionId;
    const mode = pendingDraftAccessRef.current;
    if (!mode) return;
    writeChatAccessOverride(typeof window === "undefined" ? null : window.localStorage, newSessionId, mode);
    setStoredAccessOverride({ sessionId: newSessionId, mode });
    pendingDraftAccessRef.current = null;
  }
  const liveSessionIdRef = useRef<string | null>(null);
  const creationRefreshStateRef = useRef<CreationRefreshState>({ pendingRuns: {} });
  // Tracks which generation run currently owns the displayed view. Cleared on
  // thread switch, adoption, and unmount. See ownsDisplayedView for the guard.
  const displayedCreationRunIdRef = useRef<string | null>(null);
  const viewMountedRef = useRef(false);
  const onSessionsChangedRef = useRef(onSessionsChanged);
  onSessionsChangedRef.current = onSessionsChanged;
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
  const transcriptGroupCountRef = useRef(groupedTurns.length);
  transcriptGroupCountRef.current = groupedTurns.length;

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
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  const [newResponseContent, setNewResponseContent] = useState(false);
  const observedAssistantTurnIdRef = useRef<string | null>(null);
  const observedAssistantSourceRef = useRef("");
  // null follows the newest bounded window. Release freezes its start; paging
  // replaces that window rather than accumulating the thread in the DOM.
  const [transcriptWindowStart, setTranscriptWindowStart] = useState<number | null>(null);
  const transcriptWindowStartRef = useRef<number | null>(null);
  transcriptWindowStartRef.current = transcriptWindowStart;
  // The closed fold still shows just the recent exchange. Opening it starts
  // bounded browsing; it never lifts the mounting budget.
  const [foldOpen, setFoldOpen] = useState(false);
  const foldOpenRef = useRef(false);
  foldOpenRef.current = foldOpen;
  // Distance-from-bottom captured at the instant of expansion so the prepended
  // older rows don't visually shove the viewport (restored in a layout effect).
  const expandAnchorRef = useRef<number | null>(null);
  const pageDirectionRef = useRef<-1 | 1 | null>(null);
  const releasedScrollAnchorRef = useRef<{ turnId: string | null; node: HTMLElement | null; top: number } | null>(null);
  const releasedAnchorFrameRef = useRef<number | null>(null);
  const captureReleasedScrollAnchor = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) {
      releasedScrollAnchorRef.current = null;
      return;
    }
    const viewport = scroller.getBoundingClientRect();
    let candidate: HTMLElement | null = null;
    for (const node of scroller.querySelectorAll<HTMLElement>("[data-turn-id]")) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom > viewport.top + 1 && rect.top < viewport.bottom - 1) {
        candidate = node;
        break;
      }
    }
    releasedScrollAnchorRef.current = candidate
      ? { turnId: candidate.dataset.turnId ?? null, node: candidate, top: candidate.getBoundingClientRect().top }
      : null;
  }, []);
  const restoreReleasedScrollAnchor = useCallback(() => {
    if (followingRef.current) return;
    if (releasedAnchorFrameRef.current !== null) return;
    releasedAnchorFrameRef.current = requestAnimationFrame(() => {
      releasedAnchorFrameRef.current = null;
      if (followingRef.current) return;
      const scroller = scrollRef.current;
      const anchor = releasedScrollAnchorRef.current;
      if (!scroller || !anchor) {
        captureReleasedScrollAnchor();
        return;
      }
      const anchoredNode =
        anchor.node?.isConnected
          ? anchor.node
          : Array.from(scroller.querySelectorAll<HTMLElement>("[data-turn-id]")).find(
              (node) => node.dataset.turnId === anchor.turnId,
            ) ?? null;
      if (!anchoredNode) {
        captureReleasedScrollAnchor();
        return;
      }
      const delta = anchoredNode.getBoundingClientRect().top - anchor.top;
      if (Math.abs(delta) >= 0.5) scroller.scrollTop += delta;
      captureReleasedScrollAnchor();
    });
  }, [captureReleasedScrollAnchor]);
  const updateFollowing = useCallback((next: boolean) => {
    followingRef.current = next;
    setFollowing(next);
    if (next) {
      setTranscriptWindowStart(null);
      setNewResponseContent(false);
      releasedScrollAnchorRef.current = null;
      if (releasedAnchorFrameRef.current !== null) {
        cancelAnimationFrame(releasedAnchorFrameRef.current);
        releasedAnchorFrameRef.current = null;
      }
    } else {
      setTranscriptWindowStart((start) => start ?? chatTranscriptWindow(transcriptGroupCountRef.current, null).start);
    }
    if (!next) {
      captureReleasedScrollAnchor();
    }
  }, [captureReleasedScrollAnchor]);

  // Restore before paint. Prefer a surviving overlapping turn; distance from
  // bottom handles fold changes, and an edge handles pages without an anchor.
  useLayoutEffect(() => {
    const anchor = expandAnchorRef.current;
    expandAnchorRef.current = null;
    const direction = pageDirectionRef.current;
    pageDirectionRef.current = null;
    if (anchor == null) return;
    const el = scrollRef.current;
    if (el) {
      const released = releasedScrollAnchorRef.current;
      const node = released?.turnId
        ? el.querySelector<HTMLElement>(`[data-turn-id="${CSS.escape(released.turnId)}"]`)
        : null;
      if (node && released) {
        el.scrollTop += node.getBoundingClientRect().top - released.top;
      } else if (direction !== null) {
        el.scrollTop = direction === -1 ? el.scrollHeight : 0;
      } else {
        el.scrollTop = Math.max(0, el.scrollHeight - anchor);
      }
      captureReleasedScrollAnchor();
    }
  }, [captureReleasedScrollAnchor, transcriptWindowStart, foldOpen]);

  // Release the follow-pin during browsing so a ResizeObserver cannot undo
  // the restored anchor. Stable callbacks preserve TranscriptRows' memo.
  const toggleFold = useCallback(() => {
    updateFollowing(false);
    const el = scrollRef.current;
    expandAnchorRef.current = el ? el.scrollHeight - el.scrollTop : null;
    captureReleasedScrollAnchor();
    setTranscriptWindowStart(chatTranscriptWindow(transcriptGroupCountRef.current, null).start);
    setFoldOpen(!foldOpenRef.current);
  }, [captureReleasedScrollAnchor, updateFollowing]);

  const pageTranscript = useCallback((direction: -1 | 1) => {
    const count = transcriptGroupCountRef.current;
    const current = chatTranscriptWindow(count, transcriptWindowStartRef.current);
    const next = pageChatTranscriptWindow(count, current.start, direction);
    if (next.start === current.start) return;
    updateFollowing(false);
    const el = scrollRef.current;
    expandAnchorRef.current = el ? el.scrollHeight - el.scrollTop : null;
    pageDirectionRef.current = direction;
    captureReleasedScrollAnchor();
    setTranscriptWindowStart(next.start);
    announce(direction === -1 ? "Showing earlier turns." : "Showing newer turns.");
  }, [announce, captureReleasedScrollAnchor, updateFollowing]);

  // `shouldApply` lets a caller (the effect below) veto the setState after the
  // await — a fetch that resolves after a thread switch must not overwrite the
  // new thread's model. Non-effect callers omit it and always apply.
  const refreshModelState = useCallback(async (
    shouldApply: () => boolean = () => true,
    expectedSelectionRevision = modelSelectionRevisionRef.current,
  ): Promise<ChatModelState | null> => {
    const requestId = ++modelStateRequestRef.current;
    const params = new URLSearchParams({ familiarId: familiar.id });
    if (sessionId) params.set("sessionId", sessionId);
    const canApply = () =>
      requestId === modelStateRequestRef.current &&
      expectedSelectionRevision === modelSelectionRevisionRef.current &&
      shouldApply();
    try {
      const res = await fetch(`/api/chat/model-state?${params.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as {
        ok?: boolean;
        state?: ChatModelState;
        controls?: ModelControlCapability[];
        access?: unknown;
      };
      const next = json.ok && json.state ? json.state : null;
      if (canApply()) {
        modelStateRef.current = next;
        setModelState(next);
        setModelCapabilities(json.ok && Array.isArray(json.controls) ? json.controls : []);
        setBuildAccess(json.ok ? parseChatBuildAccess(json) : null);
      }
      return next;
    } catch {
      if (canApply()) {
        modelStateRef.current = null;
        setModelState(null);
        setModelCapabilities([]);
        setBuildAccess(null);
      }
      return null;
    }
  }, [familiar.id, sessionId]);

  const refreshUsagePlan = useCallback(
    async (modelOverride?: string | null, shouldApply: () => boolean = () => true): Promise<ChatUsagePlanSnapshot | null> => {
      const params = new URLSearchParams({ familiarId: familiar.id });
      if (sessionId) params.set("sessionId", sessionId);
      const model =
        modelOverride ??
        (modelState?.effectiveModel && modelState.effectiveModel !== "unknown"
          ? modelState.effectiveModel
          : visibleModelId(session?.model ?? familiar.model ?? undefined, familiar.harness ?? undefined));
      if (model) params.set("model", model);
      try {
        // A switch re-runs the effect below as familiar and session fields
        // settle, with identical parameters; those join one request (#5668).
        // An explicit refresh (a reply completed, with its confirmed model)
        // always asks live.
        const { data } = await sharedJsonFetch<{ ok?: boolean; snapshot?: ChatUsagePlanSnapshot }>(
          `/api/chat/usage?${params.toString()}`,
          { force: modelOverride !== undefined, freshMs: USAGE_PLAN_REUSE_MS },
        );
        const json = data ?? {};
        const next = json.ok && json.snapshot ? json.snapshot : null;
        if (shouldApply()) setUsagePlan(next);
        return next;
      } catch {
        if (shouldApply()) setUsagePlan(null);
        return null;
      }
    },
    [familiar.harness, familiar.id, familiar.model, modelState?.effectiveModel, session?.model, sessionId],
  );

  useEffect(() => {
    let cancelled = false;
    // Gate the setState on !cancelled so a fetch resolving after a thread switch
    // (refreshModelState is memoized on [familiar.id, sessionId]) can't overwrite
    // the new thread's model with the previous one's.
    void refreshModelState(() => !cancelled);
    return () => {
      cancelled = true;
    };
  }, [refreshModelState]);

  // A model switch can change the available families or values. Keep only
  // explicit selections that remain valid; do not silently substitute a
  // prompt value or a provider default.
  useEffect(() => {
    setModelControls((current) => Object.fromEntries(
      Object.entries(current).filter(([family, value]) =>
        modelCapabilities.some((capability) =>
          capability.family === family && capability.values.some((option) => option.value === value),
        ),
      ),
    ) as ModelControlValues);
  }, [modelCapabilities]);

  // The Thinking · Speed chips and the Tools → Response options sections edit
  // the same selection: an explicit value per family, or nothing (Auto), which
  // leaves the runtime and model on their own default.
  const handleModelControlChange = useCallback(
    (family: ModelControlFamily, value: string | null) => {
      setModelControls((current) => {
        const next = { ...current };
        if (value) next[family] = value;
        else delete next[family];
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void refreshUsagePlan(undefined, () => !cancelled);
    return () => {
      cancelled = true;
    };
  }, [refreshUsagePlan]);

  useEffect(() => {
    writeChatComposerPrefs(typeof window === "undefined" ? null : window.localStorage, { thinkingEffort, responseSpeed, permissionMode }, "automatic");
  }, [thinkingEffort, responseSpeed, permissionMode]);

  // Persist a model choice through the existing channels: session scope when a
  // chat exists (writes the conversation's modelIntent), else familiar-default.
  // No new persistence path — the picker reuses /api/chat/model-state.
  const handleSelectModel = useCallback(
    (modelId: string | null) => {
      const selectionRevision = ++modelSelectionRevisionRef.current;
      setLastFailedSend((failed) => failed && forgetFailedSendModel(failed));
      const stagedModel = modelId ?? "";
      pendingModelOverrideRef.current = stagedModel;
      pendingModelScopeRef.current = modelId
        ? sessionId ? "session" : "next-message"
        : sessionId ? "runtime-default" : "next-message";
      // A staged model switch invalidates every prior model's controls until
      // the scoped capability response arrives; never render/send stale native values.
      setModelCapabilities([]);
      setModelControls({});
      const current = modelStateRef.current;
      const optimistic: ChatModelState = {
        familiarId: familiar.id,
        harness: current?.harness ?? canonicalHarnessId(familiar.harness ?? "claude"),
        runtime: current?.runtime ?? session?.runtime ?? null,
        effectiveModel: stagedModel,
        source: modelId ? (sessionId ? "session" : "familiar-default") : "runtime-default",
        familiarDefaultModel: sessionId ? current?.familiarDefaultModel ?? null : stagedModel || null,
        applicationState: "pending",
        reason: modelId
          ? "Applying the selected model."
          : "Using the runtime's configured default model.",
      };
      modelStateRef.current = optimistic;
      setModelState(optimistic);
      void modelMutationQueueRef.current.enqueue(async () => {
        const res = await fetch("/api/chat/model-state", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            familiarId: familiar.id,
            sessionId: sessionId ?? undefined,
            // Empty is the durable Runtime-default sentinel. Do not turn a
            // clear into a missing field that can re-expose an old default.
            model: modelId ?? "",
            scope: sessionId ? "session" : "familiar-default",
          }),
        });
        return (await res.json()) as { ok?: boolean; state?: ChatModelState };
      }).then(async (json) => {
        if (selectionRevision !== modelSelectionRevisionRef.current) return;
        if (json.ok && json.state) {
          modelStateRef.current = json.state;
          setModelState(json.state);
        }
        if (selectionRevision === modelSelectionRevisionRef.current) {
          pendingModelOverrideRef.current = undefined;
          pendingModelScopeRef.current = undefined;
        }
        await refreshModelState(
          () => selectionRevision === modelSelectionRevisionRef.current,
          selectionRevision,
        );
      }).catch(async () => {
        if (selectionRevision === modelSelectionRevisionRef.current) {
          pendingModelOverrideRef.current = undefined;
          pendingModelScopeRef.current = undefined;
          await refreshModelState(
            () => selectionRevision === modelSelectionRevisionRef.current,
            selectionRevision,
          );
        }
      });
    },
    [familiar.id, sessionId, refreshModelState],
  );
  // Switch the runtime from the composer chip. Familiar-level, like the home
  // composer's selectRuntime (/api/config is the only channel that rebinds a
  // harness) — and it applies from the next send only before a session exists.
  // Existing conversations are pinned to their persisted harness by the send
  // route, so a runtime picker must not claim to rebind an active session.
  // cave-pkapw: inside a session, picking a model writes SESSION scope, so the
  // familiar's own default is untouched and "use this for every new chat" has
  // no path from here — you had to go to Home or the Familiar studio. This
  // promotes the session's current model to that default using the SAME
  // server-side mechanism a brand-new chat's pick already uses: PATCH with
  // scope "familiar-default" and no sessionId. Deliberately not a new store —
  // cave-x0k78 was closed because a second one would fight this config.
  // `source: "session"` alone is NOT enough to offer promotion: the resolver
  // reports it whenever a session intent exists, even when that intent already
  // matches the familiar's default. Gating on it alone made the row a no-op in
  // that case, and — worse — left it on screen after a successful promotion,
  // because promoting does not clear the session intent. Compare against the
  // familiar's stored default so the row appears only when it would change it.
  const promotableModel =
    modelState?.source === "session" &&
    modelState.effectiveModel !== "unknown" &&
    modelState.effectiveModel !== modelState.familiarDefaultModel
      ? modelState.effectiveModel
      : null;
  const handlePromoteModelToDefault = useCallback(() => {
    if (!promotableModel) return;
    const selectionRevision = ++modelSelectionRevisionRef.current;
    void modelMutationQueueRef.current.enqueue(async () => {
      await fetch("/api/chat/model-state", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          familiarId: familiar.id,
          model: promotableModel,
          scope: "familiar-default",
        }),
      });
    }).catch(() => undefined).finally(() => {
      if (selectionRevision === modelSelectionRevisionRef.current) {
        // Re-read either way: the chip must reflect what the server actually
        // holds, not what we hoped it would.
        void refreshModelState(
          () => selectionRevision === modelSelectionRevisionRef.current,
          selectionRevision,
        );
      }
    });
  }, [familiar.id, promotableModel, refreshModelState]);

  const handleSelectRuntime = useCallback(
    (runtime: string) => {
      const selectionRevision = ++modelSelectionRevisionRef.current;
      // The saved failure belongs to the old runtime, as in handleUseHarnessFix.
      setLastFailedSend((failed) => failed && forgetFailedSendModel(failed));
      const nextModel = modelForRuntimeSwitch(runtime);
      pendingModelOverrideRef.current = nextModel;
      pendingModelScopeRef.current = "next-message";
      // A runtime switch invalidates the previous runtime's controls before
      // the async scoped capability refresh returns.
      setModelCapabilities([]);
      setModelControls({});
      // Optimistic: the chip flips immediately; the refetch reconciles.
      const current = modelStateRef.current;
      const optimistic: ChatModelState = {
        familiarId: familiar.id,
        harness: runtime,
        runtime: current?.runtime ?? session?.runtime ?? null,
        effectiveModel: nextModel,
        source: nextModel ? "familiar-default" : "runtime-default",
        familiarDefaultModel: nextModel || null,
        applicationState: "pending",
        reason: nextModel
          ? "Selected from the chat composer."
          : "Using the runtime's configured default model.",
      };
      modelStateRef.current = optimistic;
      setModelState(optimistic);
      const runtimeMutation = modelMutationQueueRef.current.enqueue(async () => {
        const res = await fetch("/api/config", {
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
        });
        if (!res.ok) return false;
        if (sessionId) {
          const handoff = await fetch("/api/chat/model-state", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              familiarId: familiar.id,
              sessionId,
              scope: "runtime-handoff",
              runtime,
            }),
          });
          if (!handoff.ok) return false;
        }
        // The roster's familiar.harness feeds the empty-state identity line
        // (and anything else reading the familiars list) — refresh it now
        // rather than waiting out the next natural reload.
        if (res.ok) window.dispatchEvent(new Event("cave:familiars-refresh"));
        return true;
      }).finally(async () => {
        if (selectionRevision === modelSelectionRevisionRef.current) {
          await refreshModelState(
            () => selectionRevision === modelSelectionRevisionRef.current,
            selectionRevision,
          );
        }
      }).then(
        (ok) => {
          const saved = ok === true;
          if (selectionRevision === modelSelectionRevisionRef.current) {
            if (saved) {
              pendingModelOverrideRef.current = undefined;
              pendingModelScopeRef.current = undefined;
            }
          }
          return saved;
        },
        () => false,
      );
      runtimeMutationRef.current = runtimeMutation;
    },
    [announce, familiar.id, refreshModelState, sessionId],
  );
  const pinFrameRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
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
    requestAnimationFrame(() => {
      const field = inputRef.current;
      if (!field) return;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    });
    announce("Draft added to the composer. Nothing was sent.");
  }, [announce, setInput]);
  const toggleMobileAutoMode = useCallback(() => {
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
  }, [announce, autoMissionActive, input, setInput]);
  // Attachments staged in the composer (50 total, at most 10 non-images) with drag-and-drop
  // (CHAT-D1-03: enter/leave-counted so child transitions don't flicker the
  // overlay; only file drags arm it) and paste-to-attach (CHAT-D1-02).
  // Announce staging changes without moving focus away from the draft.
  const {
    attachments,
    addFiles,
    removeAttachment,
    clearAttachments,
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
  const [starterDraftConflict, setStarterDraftConflict] = useState<{ key: string; text: string } | null>(null);
  const currentStarterConflict = starterDraftConflict?.key === scopedDraftKey ? starterDraftConflict : null;
  useEffect(() => {
    if (!initialDraft || initialDraftConsumedRef.current) return;
    const decision = initialComposerDraftDecision({ incoming: initialDraft, current: input, sessionId, expectedProject: projectRoot, project: activeProjectRoot, ready: projectLaunchReady });
    if (decision === "wait") return;
    initialDraftConsumedRef.current = true;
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

  function adoptLiveGenerationMetadata(
    live: LiveChatGenerationSnapshot,
    targetSessionId: string,
  ) {
    currentStreamHealthRunIdRef.current = live.runId ?? live.streamHealth?.runId ?? null;
    const restoredHealth = live.streamHealth ?? EMPTY_CHAT_STREAM_CLIENT_HEALTH;
    applyStreamHealthAction({ type: "hydrate", health: restoredHealth });
    stopKeysRef.current = {
      runId: currentStreamHealthRunIdRef.current,
      sessionId: targetSessionId,
    };
  }

  function maybeEmitAdoptedPendingAttentionClear(
    targetSessionId: string,
    live: LiveChatGenerationSnapshot,
  ) {
    if (!isLiveGenerationPending(live) || !live.runId) return;
    if (!adoptedPendingAttentionClearRef.current.shouldEmit(targetSessionId, live.runId)) return;
    emitAttentionClear(targetSessionId, live.runId, attentionClearWatermarkForLiveGeneration(live));
    adoptedPendingAttentionSettlementOwners.markAttentionCleared(live.controller, targetSessionId);
  }

  function emitAttentionClear(
    targetSessionId: string,
    operationId: string,
    clearWatermark?: string | null,
  ) {
    const knownSession = session?.id === targetSessionId
      ? session
      : sessions?.find((entry) => entry.id === targetSessionId) ?? null;
    // The scope that can prove absence is Workspace's own current sidebar
    // filter (the scope its session list is actually loaded under), not this
    // chat's owning familiar — a split pane, or any session whose familiar
    // differs from the active filter, would otherwise carry a scope that can
    // never prove anything relative to the list actually being polled. Fall
    // back to the session's own familiar only when the caller never learned
    // the active scope at all (activeFamiliarId is undefined, not null).
    const scopeFamiliarId = activeFamiliarId !== undefined
      ? activeFamiliarId
      : knownSession?.familiarId ?? familiar.id;
    emitChatAttentionClear(targetSessionId, operationId, {
      clearWatermark,
      scopeKey: chatAttentionProjectionScopeKey(scopeFamiliarId),
      baselineAttention: knownSession?.attention ?? null,
    });
  }

  function attentionClearWatermarkForLiveGeneration(live: LiveChatGenerationSnapshot): string | null {
    return live.clearWatermark ?? live.turns.find((turn) => turn.id === live.activeLeafId)?.createdAt ?? null;
  }

  function persistLiveTurns(
    nextTurns: Turn[],
    nextActiveLeafId: string,
    controller: AbortController | null = abortRef.current,
    targetSessionId: string | null = currentSessionRef.current,
    metadata?: LiveChatGenerationMetadata,
  ) {
    const liveSessionId = targetSessionId;
    if (!liveSessionId || !controller) return;
    const current = readLiveChatGeneration(liveSessionId);
    if (metadata && current?.runId != null && current.runId !== metadata.runId) return;
    recordLiveChatGeneration({
      sessionId: liveSessionId,
      controller,
      turns: nextTurns,
      activeLeafId: nextActiveLeafId,
      updatedAt: Date.now(),
      ...metadata,
    });
  }

  function updateLiveTurns(
    updater: (prev: Turn[]) => Turn[],
    nextActiveLeafId: string,
    controller: AbortController | null = abortRef.current,
    targetSessionId: string | null = currentSessionRef.current,
    metadata?: LiveChatGenerationMetadata,
  ) {
    // Registry-first (cave-0er): while a generation has a registry snapshot,
    // the registry is the accumulating source of truth — it lives at module
    // scope, so chunks keep landing even after this component instance
    // unmounts (navigating to another surface). Routing accumulation through
    // setTurns instead silently dropped every post-unmount update (React
    // ignores setState on unmounted instances), freezing the snapshot and
    // losing the response.
    if (targetSessionId) {
      const current = readLiveChatGeneration(targetSessionId);
      if (metadata && current?.runId != null && current.runId !== metadata.runId) return;
      const stored = advanceLiveChatGeneration(
        targetSessionId,
        updater,
        nextActiveLeafId,
        metadata,
      );
      if (stored) {
        // Mirror synchronously into THIS view's state when it is showing the
        // streaming session. Reusing the stored array means the microtask
        // notification delivers the same reference — setTurns bails, no
        // double render. A view on a different thread ignores the update; an
        // unmounted view's setTurns is a harmless no-op (the registry
        // already has the data and a remount adopts it).
        if (targetSessionId === currentSessionRef.current) {
          turnsRef.current = stored.turns;
          setTurns(stored.turns);
        }
        return;
      }
      // Stream already settled / snapshot evicted: drop background updates
      // aimed at a thread that is not on screen.
      if (targetSessionId !== currentSessionRef.current) return;
    }
    // No registry snapshot (e.g. a brand-new chat before its "session" event
    // assigns an id): plain component state, exactly as before.
    setTurns((prev) => {
      const next = updater(prev);
      turnsRef.current = next;
      persistLiveTurns(next, nextActiveLeafId, controller, targetSessionId, metadata);
      return next;
    });
  }

  useEffect(() => subscribeChatAccessInvalidation((change) => {
    if (change.sessionId !== undefined && change.sessionId !== currentSessionRef.current) return;
    transcriptResetRevisionRef.current += 1;
    refetchOnSettleRef.current = null;
    turnsRef.current = [];
    setTurns([]);
    setActiveLeafId("");
    setLinkedContext(null);
    setFlowTranscriptFallback(null);
    setLastFailedSend(null);
    projectsRetryCarry.drop();
    abortRef.current?.abort();
    abortRef.current = null;
    streamOwnerRef.current = false;
    currentStreamHealthRunIdRef.current = null;
    setBusy(false);
    setLastFailedSend(null);
    if (currentSessionRef.current === null) {
      setHistoryState("idle");
      setError("Chat access changed. Check your project and sign-in before sending again.");
    } else {
      setHistoryState(change.reason === "policy" ? "error" : change.reason);
      setError(change.reason === "denied" ? null : "Chat access changed. Reload history to check current access.");
      announce("Chat access changed. History was cleared.");
    }
  }), [announce]);

  useEffect(() => {
    if (!sessionId) return;
    return subscribeLiveChatGeneration(sessionId, (live) => {
      const latest = readLiveChatGeneration(sessionId);
      if (!live && latest) return;
      if (live && latest && latest !== live) return;
      const notificationRunId = live?.runId ?? live?.streamHealth?.runId ?? null;
      if (
        live &&
        !latest &&
        currentStreamHealthRunIdRef.current != null &&
        notificationRunId != null &&
        currentStreamHealthRunIdRef.current !== notificationRunId
      ) {
        return;
      }
      if (live && isLiveSnapshotActive(live, Date.now())) {
        adoptLiveGenerationMetadata(live, sessionId);
        maybeEmitAdoptedPendingAttentionClear(sessionId, live);
        setTurns(live.turns);
        turnsRef.current = live.turns;
        setActiveLeafId(live.activeLeafId);
        abortRef.current = live.controller;
        setHistoryState("loaded");
        setBusy(true);
        // Adopted someone else's stream (this instance mounted mid-
        // generation): reconcile from disk when it settles, because this
        // view never sees the stream's "done" event and the optimistic
        // snapshot lacks the persisted turn ids/usage.
        if (!streamOwnerRef.current) refetchOnSettleRef.current = sessionId;
        return;
      }
      abortRef.current = null;
      setBusy(false);
      if (!live && skipSettleNotifyRef.current > 0) {
        skipSettleNotifyRef.current -= 1;
        return;
      }
      // Settle (registry cleared) for a generation this view adopted but
      // does not own: the server has now persisted the full exchange (or a
      // cancel marker) — reload the conversation from disk so the completed
      // response actually appears (cave-0er). The owner skips this: its own
      // handleEvent already applied the final state.
      if (!live && refetchOnSettleRef.current === sessionId && !streamOwnerRef.current) {
        refetchOnSettleRef.current = null;
        setHistoryRetryKey((k) => k + 1);
      }
    });
  }, [sessionId]);

  // ── In-transcript find (CHAT-D9-04) ────────────────────────────────────
  // Turn-level find: case-insensitive substring over each turn's VISIBLE
  // text. `m` counts matching TURNS (honest scope — intra-turn highlighting
  // inside sanitized rendered HTML is deferred render-pipeline surgery).
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findDebouncedQuery, setFindDebouncedQuery] = useState("");
  const [findActiveIdx, setFindActiveIdx] = useState(0);
  const [findFocusNonce, setFindFocusNonce] = useState(0);
  // Sticky across open/close and across sessions, the way an editor's find
  // toggles behave — you set them because of how you search, not because of
  // what you are searching.
  const [findMatchCase, setFindMatchCase] = useState(false);
  const [findWholeWord, setFindWholeWord] = useState(false);
  // Turn id flashed with the cave-turn-found highlight after a jump.
  const [foundTurnId, setFoundTurnId] = useState<string | null>(null);
  const foundClearTimerRef = useRef<number | null>(null);
  const foundFrameRef = useRef<number | null>(null);
  const [pendingFindJump, setPendingFindJump] = useState<{ turnId: string; sessionId: string | null | undefined } | null>(null);
  const lastJumpedQueryRef = useRef("");

  const clearFoundHighlightTimer = useCallback(() => {
    if (foundFrameRef.current !== null) {
      window.cancelAnimationFrame(foundFrameRef.current);
      foundFrameRef.current = null;
    }
    if (foundClearTimerRef.current !== null) {
      window.clearTimeout(foundClearTimerRef.current);
      foundClearTimerRef.current = null;
    }
  }, []);

  // Debounce the query ~150ms so matching doesn't churn per keystroke.
  useEffect(() => {
    if (!findOpen) return;
    const timer = window.setTimeout(() => setFindDebouncedQuery(findQuery), 150);
    return () => window.clearTimeout(timer);
  }, [findOpen, findQuery]);

  // Recompute on (debounced) query change AND on turns change while open —
  // a streaming chunk can create or grow a matching turn. The band lists every
  // OCCURRENCE, so this is hit-level: two hits in one turn are two rows and
  // two Next presses, which is what a reader scanning the list expects.
  const findHits = useMemo(() => {
    if (!findOpen) return [];
    return findTranscriptHits(
      activePath.map((t) => ({
        id: t.id,
        role: t.role,
        // Match the exact prose projection used by the transcript, excluding
        // reasoning and every non-visible control marker.
        text: chatTurnVisibleText(t),
      })),
      findDebouncedQuery,
      { matchCase: findMatchCase, wholeWord: findWholeWord },
    );
  }, [findOpen, findDebouncedQuery, findMatchCase, findWholeWord, activePath]);

  // Keep the active pointer in bounds when the match set shrinks.
  useEffect(() => {
    setFindActiveIdx((i) => (findHits.length === 0 ? 0 : Math.min(i, findHits.length - 1)));
  }, [findHits]);

  const jumpToFindMatch = useCallback(
    (idx: number, matches: readonly { turnId: string }[]) => {
      const id = matches[idx]?.turnId;
      if (!id) return;
      const targetWindow = chatTranscriptWindowForTurn(groupedTurns, id, transcriptWindowStartRef.current);
      if (!targetWindow) return;
      setFindActiveIdx(idx);
      // A find jump is explicit navigation away from the tail — release the
      // stream follow-pin (CHAT-D10-01) so the next SSE chunk doesn't yank
      // the reader back to the bottom.
      if (followingRef.current) updateFollowing(false);
      expandAnchorRef.current = null;
      pageDirectionRef.current = null;
      setFoldOpen(true);
      setTranscriptWindowStart(targetWindow.start);
      setPendingFindJump({ turnId: id, sessionId });
    },
    [groupedTurns, sessionId, updateFollowing],
  );

  // The selected bounded window must commit BEFORE resolving its DOM node.
  // Opening find alone never expands or moves the transcript.
  useLayoutEffect(() => {
    if (!pendingFindJump) return;
    setPendingFindJump(null);
    if (pendingFindJump.sessionId !== sessionId) return;
    const id = pendingFindJump.turnId;
    const el = scrollRef.current?.querySelector<HTMLElement>(
      `[data-turn-id="${CSS.escape(id)}"]`,
    );
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "auto" });
    captureReleasedScrollAnchor();
    clearFoundHighlightTimer();
    setFoundTurnId(null);
    foundFrameRef.current = requestAnimationFrame(() => {
      setFoundTurnId(id);
      foundFrameRef.current = null;
    });
    foundClearTimerRef.current = window.setTimeout(() => {
      setFoundTurnId(null);
      foundClearTimerRef.current = null;
    }, 1500);
  }, [pendingFindJump, sessionId, captureReleasedScrollAnchor, clearFoundHighlightTimer]);

  useEffect(() => () => clearFoundHighlightTimer(), [clearFoundHighlightTimer]);

  // A fresh (debounced) query jumps to its first matching turn. Guarded by
  // ref so turns-driven recomputes (e.g. streaming) never re-trigger a jump.
  // Toggling Match case / Whole word re-runs the search, so it must re-jump
  // too — the key includes them, otherwise flipping a toggle leaves you parked
  // on a hit that the new options no longer produce.
  // Layout phase, not passive (#6173): the jump must commit its selected
  // window before the browser delivers a scroll event queued against the old
  // tail. A passive effect let that event land first and page the transcript
  // back to the tail, so the first hit's turn was never mounted.
  useLayoutEffect(() => {
    if (!findOpen) return;
    const key = [findMatchCase ? "c" : "", findWholeWord ? "w" : "", findDebouncedQuery].join("|");
    if (key === lastJumpedQueryRef.current) return;
    if (findHits.length > 0) {
      lastJumpedQueryRef.current = key;
      jumpToFindMatch(0, findHits);
    } else {
      lastJumpedQueryRef.current = "";
      setFindActiveIdx(0);
    }
  }, [findOpen, findDebouncedQuery, findMatchCase, findWholeWord, findHits, jumpToFindMatch]);

  // The band names who said each hit, so it needs the operator's display name
  // the same way the transcript rows do.
  const findOperatorName = userDisplayName(useUserProfile()?.profile);

  const findNext = useCallback(() => {
    if (findHits.length === 0) return;
    jumpToFindMatch((findActiveIdx + 1) % findHits.length, findHits);
  }, [findActiveIdx, findHits, jumpToFindMatch]);

  const findPrev = useCallback(() => {
    if (findHits.length === 0) return;
    jumpToFindMatch((findActiveIdx - 1 + findHits.length) % findHits.length, findHits);
  }, [findActiveIdx, findHits, jumpToFindMatch]);

  const selectFindHit = useCallback(
    (idx: number) => jumpToFindMatch(idx, findHits),
    [findHits, jumpToFindMatch],
  );

  const openFind = useCallback(() => {
    setFindOpen(true);
    setFindFocusNonce((n) => n + 1);
  }, []);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    setFindQuery("");
    setFindDebouncedQuery("");
    lastJumpedQueryRef.current = "";
    setFindActiveIdx(0);
    clearFoundHighlightTimer();
    setFoundTurnId(null);
    setPendingFindJump(null);
    // Esc hands focus back to the composer.
    inputRef.current?.focus();
  }, [clearFoundHighlightTimer]);

  // Reset find when switching sessions — match indices are per-transcript.
  useEffect(() => {
    setFindOpen(false);
    setFindQuery("");
    setFindDebouncedQuery("");
    lastJumpedQueryRef.current = "";
    setFindActiveIdx(0);
    clearFoundHighlightTimer();
    setFoundTurnId(null);
    setPendingFindJump(null);
  }, [clearFoundHighlightTimer, sessionId]);

  // Open in-thread find on a query handed in from a ⌘K Conversations hit. Keyed
  // on the nonce so it fires once per request, and declared AFTER the session
  // reset above so it wins when both run on the same session switch. The find
  // effect then auto-scrolls to the first match once the transcript loads.
  const openFindNonceRef = useRef(0);
  useEffect(() => {
    if (!openFindNonce || openFindNonce === openFindNonceRef.current) return;
    openFindNonceRef.current = openFindNonce;
    const q = (openFindQuery ?? "").trim();
    if (!q) return;
    setFindOpen(true);
    setFindQuery(q);
  }, [openFindNonce, openFindQuery]);

  // Voice new-chat: open the call overlay when routed here with autoVoice.
  // Nonce-keyed like the find effect above so it fires once per request; the
  // sessionId guard covers the one-render gap while promotion lands, AND
  // must match openVoiceSessionId — the session the nonce was armed for —
  // so a pre-session mint that resolves late (after the user switched this
  // view to a different session) can never auto-open the overlay there.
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

  // ⌘F/Ctrl+F is scoped to the chat section via this React keydown handler
  // on the section root — NOT a window-level listener — so ChatList's ⌘F
  // (session search) and browser-native find elsewhere keep working.
  const onChatSectionKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        // Stop the event short of window so a co-mounted ChatList (its ⌘F
        // session-search listener lives on window) can't steal focus while
        // the user is finding inside this chat.
        e.stopPropagation();
        openFind();
      }
      if (e.key === "Escape" && expandedAvatarTurnIdRef.current) {
        setExpandedAvatarTurnId(null);
      }
    },
    [openFind],
  );

  // Track the iOS visual viewport so the composer dock can translate up
  // by the on-screen keyboard height. `100dvh` shrinks the layout for
  // most browsers; iOS Safari is the laggard where position:sticky alone
  // leaves the dock under the keyboard until the next layout pass.
  // Keyboard height ≈ window.innerHeight - visualViewport.height; on
  // desktop both are equal so the offset stays 0.
  const vv = useVisualViewport();
  const isMobile = useIsMobile();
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
  // Shared by the phone action strip and the Tools menu's phone actions.
  const summarizeSession = () => {
    setInput((current) => current.trim() ? current : "Summarize this session and call out decisions, blockers, and next actions.");
    inputRef.current?.focus();
  };

  // Inline slash menus (/command listbox + Skills group, /model, /skill,
  // /prompt pickers) — shared hook (use-inline-slash-menus). What a pick DOES
  // stays chat's: model picks append a system line + clear, skill picks send
  // in-thread (invokeSkillOption), prompts insert-for-editing, and Enter on a
  // command runs the highlighted suggestion's intent — never the partially
  // typed text, and never recorded in ↑ history (send() owns that push).
  // Before model-state answers, a chat stays on its own saved runtime rather
  // than borrowing the familiar's current one (#5954: cody rebound to Claude
  // while this chat still runs Codex).
  const modelHarness = canonicalHarnessId(modelState?.harness ?? session?.harness ?? familiar.harness ?? "claude");
  // Stable model menu for the composer chip (independent of the /model
  // autocomplete below, which is null outside `/model <arg>` position).
  const composerModelInventory = useRuntimeModelInventory(modelHarness ?? "claude", familiar.id, modelState?.runtime ?? session?.runtime, runtimeHost);
  const composerModelOptions = composerModelInventory.models;
  const composerRuntimeOwnsDefault = composerModelInventory.defaultOwner === "runtime";
  const composerModelValue =
      pendingModelOverrideRef.current !== undefined
      ? pendingModelOverrideRef.current
      : modelState?.effectiveModel && modelState.effectiveModel !== "unknown"
      ? modelState.effectiveModel
      : "";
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
  const composerResponseSections: ComposerOptionSection[] = [
    {
      id: "access",
      label: "Access",
      value: effectivePermissionMode,
      options: [
        { value: "read", label: "Explore · read only" },
        // The same capability report as the access bar: a Build this runtime
        // refuses is shown, with its reason, but can't be chosen (#6445).
        { value: "full", label: "Build · full access", disabled: buildAccess?.available === false },
      ],
      ...(buildAccess?.available === false ? { note: `Build isn't available here: ${buildAccess.message}` } : {}),
      onChange: (value: string) => {
        if (value !== "read" && value !== "full") return;
        if (value === "full" && buildAccess?.available === false) return;
        // The menu keeps its own meaning; a pick here also ends this chat's
        // in-place override so the two never disagree (#6445).
        chooseChatAccess(sessionId, value);
        setPermissionMode(value);
        setChatAccess(null);
      },
    },
    ...(composerRuntimeOwnsDefault || composerModelOptions.length > 0 || composerModelInventory.loading
      ? [{
          id: "model",
          label: `Model · ${inventoryProvenanceLabel(composerModelInventory.provenance, composerModelInventory.loading)}`,
          value: composerModelValue,
          showUnlistedValue: true,
          options: [
            {
              value: "",
              label: "Runtime default",
            },
            ...composerModelOptions.map((m) => ({ value: m.id, label: m.label })),
          ],
          onChange: (id: string) => handleSelectModel(id || null),
        }]
      : []),
    ...modelCapabilities.map((capability) => ({
      id: `model-control-${capability.family}`,
      label: `${capability.label} — ${capability.delivery === "prompt-only" ? "Prompt guidance" : "Native"}`,
      value: modelControls[capability.family] ?? "",
      options: [
        { value: "", label: "Not set" },
        ...capability.values.map((option) => ({ value: option.value, label: option.label })),
      ],
      onChange: (value: string) => setModelControls((current) => {
        const next = { ...current };
        if (value) next[capability.family] = value;
        else delete next[capability.family];
        return next;
      }),
    })),
  ];

  // Thumbs votes are stamped with what produced the response (user-requested)
  // so the familiar analytics can aggregate per-model / per-runtime quality —
  // see /api/feedback/message GET + message-feedback-rollup.ts.
  const feedbackContext = useMemo<FeedbackContext>(
    () => ({
      familiarId: familiar.id,
      model:
        modelState?.effectiveModel && modelState.effectiveModel !== "unknown"
          ? modelState.effectiveModel
          : visibleModelId(session?.model ?? familiar.model ?? undefined, familiar.harness ?? undefined) ?? undefined,
      runtime: modelHarness,
      ...(sessionId ? { sessionId } : {}),
    }),
    [familiar.harness, familiar.id, familiar.model, modelHarness, modelState?.effectiveModel, session?.model, sessionId],
  );

  // @-file mentions (CHAT-D1-04). Typing `@` opens a workspace-file picker
  // for the selected predetermined project. The file index is fetched once
  // per root from /api/project/files and fuzzy-filtered client-side. Mentions
  // stay disjoint from the slash menu because each requires its own boundary.
  const mentionRoot = activeProjectRoot.trim();
  const [mentionIdx, setMentionIdx] = useState(0);
  // Esc hides the picker for the current input; any edit brings it back.
  const [mentionDismissed, setMentionDismissed] = useState(false);
  // Paths the user picked this draft — sent alongside the prompt so the
  // server can hand the harness resolvable absolute paths.
  const [mentionedFiles, setMentionedFiles] = useState<string[]>([]);
  // Prompt enhancement (cave-b6c2): shared model-backed hook — streams a real
  // rewrite from this thread's familiar (no scripted fallback; failures keep
  // the draft) and owns the race-safe apply/suggest/revert lifecycle.
  const preparedPromptEnhancement = prepareChatPromptEnhancement(
    input,
    Boolean(activeProjectRoot),
  );
  const promptEnhancementCommandPrefix = preparedPromptEnhancement.commandPrefix;
  const transformEnhancedPrompt = useCallback(
    (enhanced: string) => applyChatPromptEnhancement(
      { commandPrefix: promptEnhancementCommandPrefix },
      enhanced,
    ),
    [promptEnhancementCommandPrefix],
  );
  const promptEnhance = usePromptEnhance({
    draft: input,
    sourceDraft: preparedPromptEnhancement.draft,
    setDraft: setInput,
    transformEnhanced: transformEnhancedPrompt,
    familiarId: familiar.id,
    mode: preparedPromptEnhancement.mode,
    context: {
      activeProject: activeProjectRoot
        ? { name: selectedProject?.name ?? null, root: activeProjectRoot }
        : null,
      selectedFiles: [...mentionedFiles, ...attachments.map((attachment) => attachment.name)],
      recentThreadTitle: session?.title ?? null,
      modelScope: `${modelState?.source ?? "runtime-default"}:${composerModelValue}`,
      recentMessages: turns
        .filter((turn) => (turn.role === "user" || turn.role === "assistant") && !turn.pending && !turn.error)
        .slice(-4)
        .map((turn) => ({ id: turn.id, role: turn.role, text: turn.text })),
      recentToolOutcomes: turns
        .flatMap((turn) => turn.tools ?? [])
        .filter((tool) => tool.status === "ok" || tool.status === "error")
        .slice(-3)
        // Names and outcomes only: a loaded tool result stays in its card (#6486).
        .map((tool) => ({ id: tool.id, name: tool.name, status: tool.status })),
      linkedTask: linkedContext?.task ?? null,
    },
    disabled: busy,
  });
  const [mentionIndex, setMentionIndex] = useState<{ root: string; repo: boolean; files: string[] } | null>(null);
  const mentionListboxId = useId();
  const activeMentionOptionRef = useRef<HTMLButtonElement | null>(null);

  const mentionToken = useMemo(
    () => (mentionRoot ? fileMentionToken(input, composerCaret) : null),
    [input, composerCaret, mentionRoot],
  );
  const mentionMatches: string[] = useMemo(() => {
    if (!mentionToken || mentionDismissed) return [];
    if (!mentionIndex || mentionIndex.root !== mentionRoot || !mentionIndex.repo) return [];
    return filterFileMentions(mentionIndex.files, mentionToken.query, FILE_MENTION_RESULT_LIMIT);
  }, [mentionToken, mentionDismissed, mentionIndex, mentionRoot]);
  const mentionOpen = mentionMatches.length > 0;
  const mentionActiveIdx = mentionOpen ? Math.min(mentionIdx, mentionMatches.length - 1) : 0;
  // The mention picker shares the composer combobox with the slash menu but
  // the two can never open together (`@` is mid-token, `/` first-token-only),
  // so while the picker IS open these override the closed slash menu's ARIA
  // wiring (later JSX attributes win; AriaAttributes keys are optional so the
  // override spread typechecks).
  const mentionAriaOverrides: React.AriaAttributes = mentionOpen
    ? {
        "aria-expanded": true,
        "aria-controls": mentionListboxId,
        "aria-activedescendant": `${mentionListboxId}-opt-${mentionActiveIdx}`,
      }
    : {};

  // Lazy index fetch: first `@` for a given root loads it; the API's own
  // short-lived cache absorbs re-opens across composer instances.
  useEffect(() => {
    if (!mentionToken || !mentionRoot) return;
    if (mentionIndex?.root === mentionRoot) return;
    let cancelled = false;
    void (async () => {
      try {
        const params = new URLSearchParams({ root: mentionRoot, familiarId: familiar.id });
        const res = await fetch(`/api/project/files?${params.toString()}`, { cache: "no-store" });
        const json = await res.json() as { ok?: boolean; repo?: boolean; files?: string[] };
        if (cancelled) return;
        setMentionIndex({
          root: mentionRoot,
          repo: json.ok === true && json.repo === true,
          files: Array.isArray(json.files) ? json.files : [],
        });
      } catch {
        if (!cancelled) setMentionIndex({ root: mentionRoot, repo: false, files: [] });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mentionToken, mentionRoot, mentionIndex, familiar.id]);

  // Transcript file-ref links: prose refs (`src/foo.ts:42`) only render as
  // clickable when they resolve to a real file under the session's project
  // root — a rendered link is a promise the click opens it in the code rail,
  // so no root or an unindexed path keeps the ref as plain text. The index is
  // fetched once per root (same /api/project/files the @-mention picker uses;
  // the API's short-lived cache absorbs re-opens).
  const transcriptFileRoot = session?.project_root ?? projectRoot ?? null;
  const [fileRefIndex, setFileRefIndex] = useState<{ root: string; files: Set<string> } | null>(null);
  useEffect(() => {
    if (!transcriptFileRoot || fileRefIndex?.root === transcriptFileRoot) return;
    let cancelled = false;
    void (async () => {
      try {
        const params = new URLSearchParams({ root: transcriptFileRoot, familiarId: familiar.id });
        const res = await fetch(`/api/project/files?${params.toString()}`, { cache: "no-store" });
        const json = await res.json() as { ok?: boolean; repo?: boolean; files?: string[] };
        if (cancelled) return;
        setFileRefIndex({
          root: transcriptFileRoot,
          files: new Set(json.ok === true && json.repo === true && Array.isArray(json.files) ? json.files : []),
        });
      } catch {
        if (!cancelled) setFileRefIndex({ root: transcriptFileRoot, files: new Set<string>() });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [transcriptFileRoot, fileRefIndex, familiar.id]);
  const fileLinkResolver = useCallback(
    (ref: FileRef) =>
      fileRefIndex?.root === transcriptFileRoot &&
      resolveFileRefTarget(ref, transcriptFileRoot, fileRefIndex.files) != null,
    [fileRefIndex, transcriptFileRoot],
  );

  // A `.md` ref reads in the chat's own Markdown reader rather than the Code
  // workspace (Val, 2026-08-20): docs are read, not edited, at the moment they
  // are cited. The wiring event is cancelable, so claiming it here is what
  // keeps every other surface on the Code route — and a path this transcript
  // cannot resolve stays unclaimed and falls through to that route too.
  const [documentTarget, setDocumentTarget] = useState<ChatFileReaderTarget | null>(null);
  useEffect(() => {
    if (paneFocused === false) return;
    const onOpenDocument = (event: Event) => {
      // A second transcript (the right-hand chat panel) listens too; the first
      // to claim it wins, so two readers never stack over one click.
      if (event.defaultPrevented) return;
      const detail = (event as CustomEvent<{ path?: string; line?: number }>).detail;
      const path = typeof detail?.path === "string" ? detail.path : null;
      if (!path || !transcriptFileRoot || fileRefIndex?.root !== transcriptFileRoot) return;
      const rel = resolveFileRefTarget({ path }, transcriptFileRoot, fileRefIndex.files);
      if (!rel) return;
      event.preventDefault();
      setDocumentTarget({
        path: rel,
        absPath: joinProjectPath(transcriptFileRoot, rel),
        line: typeof detail?.line === "number" ? detail.line : undefined,
      });
    };
    window.addEventListener("cave:open-markdown-document", onOpenDocument as EventListener);
    return () => {
      window.removeEventListener("cave:open-markdown-document", onOpenDocument as EventListener);
    };
  }, [transcriptFileRoot, fileRefIndex, paneFocused]);

  // Insert the picked path inline, replacing the `@query` token (Claude Code
  // convention: `@src/foo.ts`), and record it for the send body.
  const selectMention = (relPath: string) => {
    if (!mentionToken) return;
    const insert = `@${relPath} `;
    const next = input.slice(0, mentionToken.start) + insert + input.slice(composerCaret);
    const nextCaret = mentionToken.start + insert.length;
    setInput(next);
    setComposerCaret(nextCaret);
    setMentionedFiles((prev) =>
      (prev.includes(relPath) ? prev : [...prev, relPath]).slice(0, MAX_FILE_MENTIONS),
    );
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(nextCaret, nextCaret);
    });
  };

  const syncComposerCaret = (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
    setComposerCaret(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
  };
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

  const activeAssistantResponse = useMemo(() => {
    const turn = activePath.findLast((turn) => turn.role === "assistant");
    return {
      turnId: turn?.id ?? null,
      source: turn
        ? JSON.stringify(
            extractChatRenderedText(turn.text, { pending: Boolean(turn.pending) }),
          )
        : "",
    };
  }, [activePath]);
  const activeAssistantTurnId = activeAssistantResponse.turnId;
  const activeAssistantSource = activeAssistantResponse.source;

  useEffect(() => {
    const turnChanged = observedAssistantTurnIdRef.current !== activeAssistantTurnId;
    const sourceChanged = observedAssistantSourceRef.current !== activeAssistantSource;
    observedAssistantTurnIdRef.current = activeAssistantTurnId;
    observedAssistantSourceRef.current = activeAssistantSource;

    if (following) {
      setNewResponseContent(false);
      return;
    }
    if (activeAssistantTurnId !== null && (turnChanged || sourceChanged)) {
      setNewResponseContent(true);
    }
  }, [activeAssistantSource, activeAssistantTurnId, following]);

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
    const keepLiveSession = () =>
      shouldKeepLiveNewChatState({
        sessionId,
        currentSessionId: currentSessionRef.current,
        liveSessionId: liveSessionIdRef.current,
        turnCount: turnsRef.current.length,
      });

    if (shouldKeepLiveNewChatState({
      sessionId,
      currentSessionId: currentSessionRef.current,
      liveSessionId: liveSessionIdRef.current,
      turnCount: turnsRef.current.length,
    })) {
      setHistoryState("loaded");
      return;
    }
    setObservedRun(null);
    const isThreadSwitch = currentSessionRef.current !== sessionId;
    currentSessionRef.current = sessionId;
    liveSessionIdRef.current = null;
    // A queued follow-up belongs to the conversation that was visible when it
    // was composed. Never let a thread switch dispatch it into another chat.
    if (isThreadSwitch) {
      earlierRunErrorVersionRef.current += 1;
      // Clearing display ownership on any thread switch means an in-flight
      // generation from the previous view can no longer adopt.
      displayedCreationRunIdRef.current = null;
      queuedMessagesRef.current = [];
      setQueuedMessages([]);
    }
    // Reset the settle-refetch marker on every (re)load; the live-snapshot
    // branches below re-arm it when there is actually an adopted or possibly-
    // orphaned stream to reconcile. A marker left armed after a normal disk
    // load would fire a spurious reload after the NEXT send settles.
    refetchOnSettleRef.current = null;
    // Thread switch: release streaming state owned by the PREVIOUS thread so its
    // busy lock / Esc-cancel don't bleed onto this one. A background stream
    // keeps running via its registry snapshot + controller; the live-snapshot
    // branch below re-arms busy/abortRef if THIS thread is the one streaming.
    setBusy(false);
    abortRef.current = null;
    stopKeysRef.current = { runId: null, sessionId: null };
    setLinkedContext(null);
    // An armed "Start a task" belongs to the thread it was armed on.
    taskArmedRef.current = false;
    setTaskArmed(false);
    setPlanSelected(false);
    setFlowTranscriptFallback(null);
    if (!sessionId) {
      setTurns([]);
      setActiveLeafId("");
      setHistoryState("idle");
      return;
    }
    const live = readLiveChatGeneration(sessionId);
    if (live && isLiveSnapshotActive(live, Date.now())) {
      adoptLiveGenerationMetadata(live, sessionId);
      maybeEmitAdoptedPendingAttentionClear(sessionId, live);
      setTurns(live.turns);
      turnsRef.current = live.turns;
      setActiveLeafId(live.activeLeafId);
      setFlowTranscriptFallback(null);
      abortRef.current = live.controller;
      setHistoryState("loaded");
      setBusy(true);
      // Adopting a stream this instance did not start (remount mid-
      // generation): reconcile from disk when it settles — this view never
      // sees the stream's "done" event (cave-0er).
      if (!streamOwnerRef.current) refetchOnSettleRef.current = sessionId;
      return;
    }
    if (live) {
      // Stale/aborted snapshot whose cleanup never ran — evict it so neither
      // this view nor the subscription re-adopts a dead "Streaming…" state,
      // then fall through to loading the conversation from disk. The evict
      // emits a null notification; swallow it (we are about to load from
      // disk anyway). If the orphaned stream is in fact still running, its
      // own clear on settle fires a SECOND notification — arm the settle
      // refetch so the finished response gets picked up then (cave-0er).
      skipSettleNotifyRef.current += 1;
      clearLiveChatGeneration(sessionId);
      if (!live.controller.signal.aborted) refetchOnSettleRef.current = sessionId;
      // A still-pending snapshot (see isLiveGenerationPending above) had
      // already optimistically cleared sidebar attention via
      // emitChatAttentionClear when it was adopted. Evicting it here — dead
      // orphan cleanup, not a real settlement — must not leave that
      // projection "pending" forever (no owning generation is left to ever
      // settle it). Settle it now as "failed": we cannot prove the human's
      // request actually got a persisted reply, and fabricating "persisted"
      // risks permanently hiding attention on a request that never got
      // answered. Reconciling canonical sessions once afterward repaints the
      // sidebar from disk truth (a genuinely still-running orphan stream's
      // later settle must be a no-op against both the already-cleared
      // operation and this one reload).
      if (isLiveGenerationPending(live) && live.runId) {
        externallySettledChatAttentionControllers.mark(live.controller, sessionId, live.runId);
        emitChatAttentionSettlement(sessionId, live.runId, "failed");
        onSessionsChangedRef.current?.();
      }
    }
    const endThreadSpan = startSpan(THREAD_OPEN_SPAN);
    return startChatHistoryLoad({
      sessionId,
      isThreadSwitch,
      flowBackedSession,
      sources: {
        ...chatHistorySources,
        subscribeInvalidation: (targetSessionId, invalidate) => subscribeChatAccessInvalidation((change) => {
          if (change.sessionId === undefined || change.sessionId === targetSessionId) {
            invalidate(change.reason);
          }
        }),
      },
      view: {
        readTurns: () => turnsRef.current,
        syncTurns: (next) => { turnsRef.current = next; },
        readResetRevision: () => transcriptResetRevisionRef.current,
        hasLiveGeneration: () => {
          const live = readLiveChatGeneration(sessionId);
          return Boolean(live && isLiveSnapshotActive(live, Date.now()));
        },
        keepLiveSession,
        setTurns,
        setActiveLeafId,
        setState: setHistoryState,
        setFollowingRun: (run) => setObservedRun(run ? { sessionId, runId: run.runId } : null),
        hasQueuedReplyForRun: (id) => queuedMessagesRef.current.some(message => message.observedRunId === id),
        onFollowedReply: releaseObservedQueue,
        setContext: setLinkedContext,
        setFallback: setFlowTranscriptFallback,
        onPaint: () => {
          endThreadSpan();
          markStartupSettled();
        },
      },
    });
  }, [sessionId, historyRetryKey, flowBackedSession]);

  // A 404 for a chat that is no longer in the list is a deleted (or moved)
  // chat, not a transcript still to be written (#5583): say so, refresh the
  // list so its row goes, and drop the transcript's encrypted offline copy.
  // The open chat's `session` row is deliberately retained by the router after
  // it leaves the list, so absence is read from the list itself.
  const chatListed = Boolean(sessionId) && (sessions ?? []).some((entry) => entry.id === sessionId);
  const chatGone = historyState === "missing" && Boolean(sessionId) && !chatListed && !flowBackedSession;
  const goneChatHandledRef = useRef<string | null>(null);
  useEffect(() => {
    // Once per chat: onSessionsChanged need not be a stable identity, and a
    // list refresh must not re-trigger this cleanup.
    if (!chatGone || !sessionId || goneChatHandledRef.current === sessionId) return;
    goneChatHandledRef.current = sessionId;
    invalidateConversation(sessionId);
    void deleteOfflineCacheEntry("conversation", sessionId);
    onSessionsChanged?.();
  }, [chatGone, sessionId, onSessionsChanged]);

  // Pin: while following, snap the scroller to the bottom INSTANTLY
  // (scrollTop assignment inside a rAF, coalescing multiple triggers per
  // frame). Never a queued smooth animation per chunk — that is the
  // CHAT-D10-01 bug, and instant pinning also satisfies
  // prefers-reduced-motion during streaming (CHAT-D13-03).
  const schedulePin = useCallback(() => {
    if (!followingRef.current) return;
    if (pinFrameRef.current !== null) return;
    pinFrameRef.current = requestAnimationFrame(() => {
      pinFrameRef.current = null;
      const el = scrollRef.current;
      if (!el || !followingRef.current) return;
      el.scrollTop = el.scrollHeight;
    });
  }, []);

  useEffect(() => {
    schedulePin();
  }, [turns, schedulePin]);

  // CHAT-D10-04: turns mutations are not the only thing that moves the tail.
  // MarkdownBlock (async mdToHtml), SyntaxBlock (async shiki swap), mermaid,
  // and images all change transcript height AFTER the final turns-driven pin
  // lands — without this observer the viewport is left sitting above the
  // bottom while `following` is still true ("the chat scrolled up by
  // itself"). While following, ANY size change of the thread (content
  // growth) or the scroller (composer/window resize) re-pins through the
  // same coalesced rAF. While released, late async layout above the viewport
  // preserves the first visible turn's screen position, which stands in for
  // native scroll anchoring in WKWebView.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (followingRef.current) {
        schedulePin();
        return;
      }
      restoreReleasedScrollAnchor();
    });
    ro.observe(scroller);
    const thread = threadRef.current;
    if (thread) ro.observe(thread);
    return () => ro.disconnect();
  }, [restoreReleasedScrollAnchor, schedulePin]);

  useEffect(() => () => {
    if (pinFrameRef.current !== null) {
      cancelAnimationFrame(pinFrameRef.current);
      // MUST null: StrictMode (dev) and Suspense reveals re-run effects while
      // refs persist. Leaving the cancelled id in place wedges the coalescing
      // guard in schedulePin, and no pin ever runs again for the lifetime of
      // the component — the "chat opens at the top and never follows" bug.
      pinFrameRef.current = null;
    }
    if (releasedAnchorFrameRef.current !== null) {
      cancelAnimationFrame(releasedAnchorFrameRef.current);
      releasedAnchorFrameRef.current = null;
    }
  }, []);

  // A freshly opened chat (or session switch) follows by default; the pin
  // effect above then handles the initial scroll-to-bottom once history lands.
  // Reset the page and fold too; switching never remounts ChatView or its stream.
  useEffect(() => {
    updateFollowing(true);
    // The fold is per-thread: arriving in a new chat should land on its recent
    // exchange, not inherit the last thread's expansion.
    setFoldOpen(false);
    expandAnchorRef.current = null;
    pageDirectionRef.current = null;
    releasedScrollAnchorRef.current = null;
  }, [sessionId, updateFollowing]);

  // Release on intent: only USER input events detach following. Programmatic
  // pins (scrollTop assignment, FAB scrollTo) emit scroll events but never
  // wheel/touch/key/scrollbar-grab events, so they are structurally excluded
  // from intent detection here.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let lastTouchY: number | null = null;
    // A transcript that doesn't overflow can't be scrolled away from the
    // bottom — releasing there would only strand the FAB with nothing to
    // re-pin it (re-pin needs a scroll event that will never come).
    const scrollable = () => el.scrollHeight - el.clientHeight > 1;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0 && followingRef.current && scrollable()) updateFollowing(false);
    };
    const onTouchStart = (e: TouchEvent) => {
      lastTouchY = e.touches[0]?.clientY ?? null;
    };
    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY;
      if (y === undefined) return;
      // Finger moving down the screen drags content down = scrolling up.
      if (lastTouchY !== null && y > lastTouchY && followingRef.current && scrollable()) {
        updateFollowing(false);
      }
      lastTouchY = y;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.key === "PageUp" || e.key === "Home" || e.key === "ArrowUp") && followingRef.current) {
        updateFollowing(false);
      }
    };
    // Scrollbar drags emit no wheel/touch/key events, so without this a
    // scrollbar scroll-up left `following` armed and the next SSE chunk
    // yanked the reader straight back to the bottom. A grab lands on the
    // scroller itself with its X past the content box (the gutter, LTR);
    // only an actual upward move during the grab releases, so clicking the
    // padding or grabbing without moving changes nothing.
    let scrollbarGrab = false;
    const onMouseDown = (e: MouseEvent) => {
      if (e.target === el && e.offsetX >= el.clientWidth) scrollbarGrab = true;
    };
    const onMouseUp = () => {
      scrollbarGrab = false;
    };
    const onScroll = () => {
      if (!scrollbarGrab || !followingRef.current) return;
      if (el.scrollHeight - el.scrollTop - el.clientHeight > 4) updateFollowing(false);
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("keydown", onKeyDown);
    el.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mouseup", onMouseUp);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("keydown", onKeyDown);
      el.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mouseup", onMouseUp);
      el.removeEventListener("scroll", onScroll);
    };
  }, [updateFollowing]);

  // Re-pin: only when the user actually returns to the true bottom (small
  // epsilon). While following this is a no-op, so the pin's own scroll events
  // can never count as user intent.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      if (followingRef.current) return;
      captureReleasedScrollAnchor();
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
      const mountedWindow = chatTranscriptWindow(
        transcriptGroupCountRef.current,
        transcriptWindowStartRef.current,
      );
      if (gap <= 4 && mountedWindow.end === transcriptGroupCountRef.current) updateFollowing(true);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [captureReleasedScrollAnchor, updateFollowing]);

  const paneCanAutofocus = useRef(paneFocused !== false);
  paneCanAutofocus.current = paneFocused !== false;
  useEffect(() => {
    const composer = inputRef.current;
    if (!composer || !paneCanAutofocus.current || !canAutofocusElement(composer)) return;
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

  const runCovenExec = async (subcommand: "doctor" | "daemon") => {
    appendSystem(`$ coven ${subcommand}${subcommand === "daemon" ? " status" : ""}\nrunning…`);
    try {
      const res = await fetch("/api/coven/exec", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ command: subcommand }),
      });
      const json = await res.json();
      const out = [json.stdout, json.stderr].filter(Boolean).join("\n").trim();
      appendSystem(
        json.ok
          ? `coven ${subcommand} — exit 0\n\n${out || "(no output)"}`
          : `coven ${subcommand} — failed${json.exitCode != null ? ` (exit ${json.exitCode})` : ""}\n\n${out || json.error || "(no output)"}`,
      );
    } catch (err) {
      appendSystem(
        `coven ${subcommand} — error: ${err instanceof Error ? err.message : "unknown"}`,
      );
    }
  };

  // /image (cave-i6dx): generate an image via POST /api/images/generate and
  // land it as a real user→assistant turn pair with the picture attached —
  // rendered inline and persisted to the conversation (unlike appendSystem's
  // ephemeral output). The generation is deliberately outside the busy/stream
  // machinery: it's a bounded fetch, not a harness stream.
  const runImageGeneration = async (prompt: string) => {
    const targetSessionId = currentSessionRef.current;
    const now = new Date().toISOString();
    // Mid-stream, the registry's leaf is fresher than this view's state
    // (same reasoning as appendSystem).
    const live = targetSessionId ? readLiveChatGeneration(targetSessionId) : null;
    const parentId = (live?.activeLeafId ?? activeLeafId) || null;
    const userTurn: Turn = {
      id: crypto.randomUUID(),
      parentId,
      role: "user",
      text: `/image ${prompt}`,
      createdAt: now,
    };
    const assistantTurn: Turn = {
      id: crypto.randomUUID(),
      parentId: userTurn.id,
      role: "assistant",
      text: "",
      pending: true,
      createdAt: now,
      progress: [
        { id: "image-gen", label: "Generating image", status: "running", createdAt: now },
      ],
    };
    updateLiveTurns((prev) => [...prev, userTurn, assistantTurn], assistantTurn.id);
    setActiveLeafId(assistantTurn.id);
    announce("Generating image");

    // Settle the pending assistant turn in place (success or failure).
    const settle = (settled: Turn) => {
      updateLiveTurns(
        (prev) => prev.map((t) => (t.id === assistantTurn.id ? settled : t)),
        settled.id,
      );
    };

    let settledTurn: Turn;
    try {
      const res = await fetch("/api/images/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt, familiarId: familiar.id }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        dataUrl?: string;
        mime?: string;
        provider?: string;
        model?: string;
        size?: string;
        error?: string;
        hint?: string;
        providerMessage?: string;
      } | null;
      if (!res.ok || !json?.ok || !json.dataUrl) {
        const detail = json?.hint ?? json?.providerMessage ?? json?.error ?? `HTTP ${res.status}`;
        settledTurn = {
          ...assistantTurn,
          pending: false,
          text: `Couldn't generate the image: ${detail}`,
          progress: [
            { id: "image-gen", label: "Image generation failed", status: "error", createdAt: now },
          ],
        };
      } else {
        // Validate + bound the payload exactly like user-attached images; an
        // oversized image degrades to a note instead of a broken turn.
        const image = cleanImageDataUrl(json.dataUrl);
        const ext = (json.mime ?? "image/png").split("/")[1] ?? "png";
        const detailBits = [json.model, json.size].filter(Boolean).join(", ");
        if (image) {
          settledTurn = {
            ...assistantTurn,
            pending: false,
            text: `Generated image — “${prompt}”${detailBits ? ` (${detailBits})` : ""}`,
            attachments: [
              {
                name: `image-${Date.now()}.${ext}`,
                mimeType: image.mimeType,
                dataUrl: image.dataUrl,
              },
            ],
            progress: [],
          };
        } else {
          settledTurn = {
            ...assistantTurn,
            pending: false,
            text: `The generated image was too large to attach${detailBits ? ` (${detailBits})` : ""}. Try a smaller size in Familiar Studio → Brain → Image generation.`,
            progress: [],
          };
        }
      }
    } catch (err) {
      settledTurn = {
        ...assistantTurn,
        pending: false,
        text: `Couldn't generate the image: ${err instanceof Error ? err.message : "network error"}`,
        progress: [
          { id: "image-gen", label: "Image generation failed", status: "error", createdAt: now },
        ],
      };
    }
    settle(settledTurn);
    announce(settledTurn.attachments?.length ? "Image ready" : "Image generation failed");

    // Persist both turns so the image survives reloads. Brand-new chats have
    // no session id yet — the turns stay view-local there (same as /doctor).
    if (targetSessionId) {
      invalidateConversation(targetSessionId);
      try {
        await fetch(`/api/chat/conversation/${encodeURIComponent(targetSessionId)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            turns: [userTurn, settledTurn],
            activeLeafId: settledTurn.id,
            familiarId: familiar.id,
            harness: modelHarness,
          }),
        });
      } catch {
        // Optimistic — the transcript already shows the image.
      }
    }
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
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      if (ins.selectStart !== undefined && ins.selectEnd !== undefined) {
        el.setSelectionRange(ins.selectStart, ins.selectEnd);
      } else {
        el.setSelectionRange(ins.text.length, ins.text.length);
      }
    });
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
    setTimeout(() => sendRaw(buildSkillPrompt(s, "", carried)), 0);
    inputRef.current?.focus();
  };

  const intentFromSlash = (raw: string): boolean => {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("/")) return false;
    const { token, args } = splitSlashCommandPrompt(trimmed);
    const command = canonicalize(token) ?? token;

    if (command === "/clear") {
      // Tear down any in-flight stream first (no-op when idle). Otherwise the
      // live registry stays the source of truth and the next assistant_chunk
      // mirrors the just-cleared turns back, while busy stays set.
      cancelSend();
      liveSessionIdRef.current = null;
      transcriptResetRevisionRef.current += 1;
      setTurns([]);
      setActiveLeafId("");
      setInput("");
      setAutoMission(null);
      setAutoFeedbackOpen(false);
      clearAutoMission(sessionId, typeof window === "undefined" ? null : window.localStorage);
      return true;
    }
    if (command === "/help") {
      appendSystem(formatHelp());
      setInput("");
      return true;
    }
    if (command === "/model") {
      const current =
        modelState?.effectiveModel && modelState.effectiveModel !== "unknown"
          ? modelState.effectiveModel
          : null;
      if (!args.trim()) {
        appendSystem(
          formatModelList(
            modelHarness,
            current,
            composerModelOptions,
            composerModelInventory.allowCustom,
          ),
        );
        setInput("");
        return true;
      }
      if (isRuntimeDefaultModelArg(args)) {
        handleSelectModel(null);
        appendSystem("Model reset to the runtime default.");
        setInput("");
        return true;
      }
      const id = resolveModelArg(
        args,
        modelHarness,
        composerModelOptions,
        composerModelInventory.allowCustom,
      );
      if (!id) {
        appendSystem(`Unknown model "${args.trim()}". Type /model to list the options.`);
        setInput("");
        return true;
      }
      handleSelectModel(id);
      appendSystem(`Model set to ${id}.`);
      setInput("");
      return true;
    }
    if (command === "/auto" || command === "/autopilot") {
      const storage = typeof window === "undefined" ? null : window.localStorage;
      const sub = args.trim().toLowerCase();
      // `/auto stop` is the escape hatch: a mission only ends on its own when
      // the familiar emits a `done` marker, and nothing guarantees it ever
      // does. Without a manual end a mission that quietly derails stays armed
      // forever, and the human has no way to rate what did happen.
      if (sub === "stop" || sub === "end" || sub === "cancel") {
        setInput("");
        const ended = sessionId
          ? cancelAutoMission(sessionId, storage)
          : autoMission && !autoMission.completedAt
            ? {
                ...autoMission,
                completedAt: new Date().toISOString(),
                outcome: "cancelled" as const,
                feedbackPending: true,
              }
            : null;
        if (!ended) {
          appendSystem("No auto mission is running in this chat.");
          return true;
        }
        setAutoMission(ended);
        setAutoFeedbackOpen(true);
        appendSystem("Auto mission ended. Rate it so the next one goes better.");
        return true;
      }
      if (sub === "status") {
        setInput("");
        appendSystem(
          autoMission && !autoMission.completedAt
            ? `Auto mission running since ${new Date(autoMission.startedAt).toLocaleString()} — ${autoMission.mission}`
            : "No auto mission is running in this chat.",
        );
        return true;
      }
      if (!args.trim()) {
        appendSystem(
          "Give it a mission — e.g. /auto clean up the failing tests in src/lib. It may ask a few clarifying questions up front, then works silently and only pings you again on completion or when blocked. Use /auto stop to end one early, /auto status to check.",
        );
        setInput("");
        return true;
      }
      const mission = args.trim();
      // First-run framing. /auto is the one command that changes the shape of
      // the conversation itself — the familiar stops answering until it is
      // finished — and silence is indistinguishable from a broken session if
      // nobody told you to expect it. So the first mission spends one beat
      // explaining the contract, with the command still loaded in the composer
      // so confirming costs a single keystroke.
      if (storage && !storage.getItem(AUTO_BRIEFED_KEY)) {
        try {
          storage.setItem(AUTO_BRIEFED_KEY, "1");
        } catch {
          /* storage unavailable — brief once per session rather than never */
        }
        appendSystem(
          [
            "Autonomous mission mode — how this goes:",
            "• It may ask everything it needs up front, then goes quiet and works. Silence means working, not stuck.",
            "• It comes back to you exactly twice-worth: when it finishes, or when it genuinely needs you (permissions, credentials, a call that is yours to make). Either way you get a notification, so you can close this and walk away.",
            "• It won't take an irreversible action on your behalf without asking first.",
            "• `/auto stop` ends it whenever you like; `/auto status` checks in without interrupting it.",
            "",
            "Press enter to start the mission.",
          ].join("\n"),
        );
        setInput(trimmed);
        return true;
      }
      setInput("");
      const record: AutoMissionRecord = {
        mission,
        familiarId: familiar.id,
        startedAt: new Date().toISOString(),
        notified: [],
        completedAt: null,
        outcome: null,
        lastActivityAt: Date.now(),
        feedbackPending: false,
      };
      writeAutoMission(sessionId, record, storage);
      setAutoMission(record);
      setAutoFeedbackOpen(false);
      void fetch(`/api/auto-mode/feedback?familiarId=${encodeURIComponent(familiar.id)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((json: { digest?: string } | null) => {
          setTimeout(() => sendRaw(buildAutoModeDirective(mission, json?.digest)), 0);
        })
        .catch(() => {
          setTimeout(() => sendRaw(buildAutoModeDirective(mission)), 0);
        });
      return true;
    }
    if (command === "/skill" || command === "/skills") {
      if (!args.trim()) {
        // Bare /skill or /skills: list everything (the inline picker shows the
        // same list while typing; this is the submitted fallback).
        appendSystem(formatSkillList(skills));
        setInput("");
        return true;
      }
      const invocation = resolveSkillInvocation(args, skills);
      if (!invocation) {
        // Keep the draft: an unknown skill is usually a typo, and clearing the
        // composer would destroy whatever else the operator had written.
        appendSystem(`Unknown skill "${args.trim()}". Type /skills to list the options.`);
        return true;
      }
      const { skill, args: skillArgs } = invocation;
      // A hinted skill submitted without arguments (and not already the exact
      // `/skill <id>` form — that means "run it anyway") autofills for editing.
      if (skill.argumentHint && !skillArgs && trimmed.toLowerCase() !== `/skill ${skill.id}`.toLowerCase()) {
        const next = `/skill ${skill.id} `;
        completeComposerText(next, next.length);
        return true;
      }
      setInput("");
      // Invoke by sending a directive to the active familiar's harness, which
      // owns Skill execution (mirrors the /run prompt-send pattern).
      setTimeout(() => sendRaw(buildSkillPrompt(skill, skillArgs)), 0);
      return true;
    }
    if (command === "/prompt" || command === "/prompts") {
      if (!args.trim()) {
        // Bare /prompt or /prompts: list everything (the inline picker shows
        // the same list while typing; this is the submitted fallback).
        appendSystem(formatPromptList(prompts));
        setInput("");
        return true;
      }
      const prompt = resolvePromptArg(args, prompts);
      if (!prompt) {
        appendSystem(`Unknown prompt "${args.trim()}". Type /prompts to list the options.`);
        setInput("");
        return true;
      }
      insertPrompt(prompt);
      return true;
    }
    if (command === "/save") {
      // Save links to the Research desk (cave-avrt): extract every http(s)
      // URL from the arguments, persist auto-organized, report the buckets.
      const urls = extractLinks(args);
      if (urls.length === 0) {
        appendSystem(
          "Paste one or more links — e.g. /save https://example.com/post. They're saved to the Research desk's Links shelf, auto-organized by kind.",
        );
        setInput("");
        return true;
      }
      setInput("");
      void fetch("/api/links", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ urls, source: "chat" }),
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            added?: { category: string }[];
            duplicates?: string[];
            error?: string;
          } | null;
          if (!res.ok || !data?.ok) {
            appendSystem(`Couldn't save: ${data?.error ?? `HTTP ${res.status}`}`);
            return;
          }
          const added = data.added ?? [];
          const buckets = [...new Set(added.map((l) => LINK_CATEGORY_META[l.category as LinkCategory]?.label ?? l.category))];
          const dupes = data.duplicates?.length ?? 0;
          if (added.length === 0) {
            appendSystem(dupes > 0 ? "Already saved — the Research desk has those links." : "Nothing new to save.");
            return;
          }
          appendSystem(
            `Saved ${added.length} link${added.length === 1 ? "" : "s"} to the Research desk (${buckets.join(", ")})${dupes > 0 ? ` — ${dupes} already saved` : ""}.`,
          );
        })
        .catch(() => appendSystem("Couldn't save — is the desktop reachable?"));
      return true;
    }
    if (command === "/research") {
      // Chat-invoked research (#4808): this does NOT create a chat-local
      // research widget. It creates the same ResearchMission the Research Desk
      // creates, stamped with a chat origin naming this conversation, so the
      // run is one object the desk can work on and project back to here.
      const built = buildResearchChatRunInput({
        familiarId: familiar.id,
        sessionId: sessionId ?? "",
        intent: args,
      });
      if (!built.ok) {
        appendSystem(built.message);
        setInput("");
        return true;
      }
      setInput("");
      void createResearchMission(built.input)
        .then(async (result) => {
          if (!result.ok || !result.mission) {
            appendSystem(`Research couldn't start: ${result.error ?? "the run was refused"}`);
            return;
          }
          // Persist the run id on the turns, not a frozen copy of the card's UI
          // state (#4808): after a reload the inline projection rehydrates from
          // the canonical ResearchMission via researchRunId.
          const now = new Date().toISOString();
          const targetSessionId = currentSessionRef.current;
          const live = targetSessionId ? readLiveChatGeneration(targetSessionId) : null;
          const parentId = (live?.activeLeafId ?? activeLeafId) || null;
          const userTurn: Turn = {
            id: crypto.randomUUID(),
            parentId,
            role: "user",
            text: `/research ${args}`,
            createdAt: now,
            researchRunId: result.mission.id,
          };
          const assistantTurn: Turn = {
            id: crypto.randomUUID(),
            parentId: userTurn.id,
            role: "assistant",
            text: formatResearchRunStarted(result.mission),
            createdAt: now,
            researchRunId: result.mission.id,
          };
          updateLiveTurns((prev) => [...prev, userTurn, assistantTurn], assistantTurn.id);
          // The appended pair becomes the active path (same as the /image flow) so
          // the confirmation and its run card render immediately.
          setActiveLeafId(assistantTurn.id);
          if (targetSessionId) {
            invalidateConversation(targetSessionId);
            try {
              await fetch(`/api/chat/conversation/${encodeURIComponent(targetSessionId)}`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  turns: [userTurn, assistantTurn],
                  activeLeafId: assistantTurn.id,
                  familiarId: familiar.id,
                  harness: modelHarness,
                }),
              });
            } catch {
              // Optimistic — the transcript already shows the run card.
            }
          }
        })
        .catch(() => appendSystem("Research couldn't start — is the desktop reachable?"));
      return true;
    }
    if (command === "/doctor" || command === "/daemon") {
      setInput("");
      void runCovenExec(command === "/doctor" ? "doctor" : "daemon");
      return true;
    }
    if (command === "/image") {
      if (!args.trim()) {
        appendSystem(
          "Describe the image to generate — e.g. /image a watercolor fox reading by candlelight. Provider and model come from Familiar Studio → Brain → Image generation.",
        );
        setInput("");
        return true;
      }
      setInput("");
      void runImageGeneration(args.trim());
      return true;
    }
    if (command === "/canvas") {
      if (!args.trim()) {
        // The Canvas page retired — /canvas generates inline; saved sketches live in the Canvas tab.
        appendSystem("Describe what to sketch — e.g. /canvas a pricing page with three tiers. Saved sketches live in the Canvas tab.");
        setInput("");
        return true;
      }
      setInput("");
      const wrapped = buildSketchPrompt(args);
      setTimeout(() => void sendRaw(args, [], [], { promptOverride: wrapped }), 0);
      return true;
    }
    if (command === "/diagram") {
      const brief = args.trim();
      setInput("");
      const wrapped = buildDiagramGuidePrompt(brief);
      setTimeout(
        () => void sendRaw(brief || DIAGRAM_COMMAND_START, [], [], { promptOverride: wrapped }),
        0,
      );
      return true;
    }
    // Workspace-level commands routed through the parent
    if (onSlashCommand?.(command, args)) {
      setInput("");
      return true;
    }
    // /run, /codex, /claude — fall through into a normal send
    if (command === "/run" || command === "/codex" || command === "/claude") {
      if (!args.trim()) return true;
      setInput("");
      setTimeout(() => sendRaw(args), 0);
      return true;
    }
    // Unknown slash command: surface inline rather than send to the harness
    appendSystem(`Unknown command: ${token}. Try /help.`);
    setInput("");
    return true;
  };

  const sendRaw = async (
    text: string,
    outgoingAttachments: ChatAttachment[] = [],
    outgoingMentions: string[] = [],
    opts?: ChatSendOptions,
    controlsOverride?: ChatSendControls,
    allowBusy = false,
    submission?: { canSend: () => boolean; onPersisted: () => void },
  ) => {
    if (!firstUse.ensureIntroduction()) return;
    if (text.trim() || outgoingAttachments.length > 0) projectsRetryCarry.drop();
    // A runtime picker writes the familiar binding through /api/config. Wait
    // for that read-modify-write before resolving the send body; otherwise an
    // immediate send can launch the old harness even though the chip already
    // shows the new one.
    if (text.trim() || outgoingAttachments.length > 0) freezeComposeContext();
    const runtimeMutation = runtimeMutationRef.current;
    if (runtimeMutation) {
      const runtimeSaved = await runtimeMutation;
      if (runtimeMutationRef.current === runtimeMutation && runtimeSaved) {
        runtimeMutationRef.current = null;
      }
      // New Chat can remount the same draft scope. The old instance must not
      // start a run after its cleanup has already revoked display ownership.
      if (!viewMountedRef.current || currentDraftKeyRef.current !== scopedDraftKey) {
        if (!readComposerDraft(scopedDraftKey)) writeComposerDraft(scopedDraftKey, text);
        announce("Chat changed while saving runtime settings. Your message was kept as a draft.", "assertive");
        return;
      }
      if (!runtimeSaved) {
        setError("Runtime selection could not be saved; message not sent.");
        return;
      }
    }
    // A card may become stale while the runtime binding is being saved.
    if (submission && !submission.canSend()) return;
    const trimmed = text.trim();
    const submitPrompt = opts?.promptOverride?.trim() || trimmed;
    if (!trimmed && outgoingAttachments.length === 0) return;
    const requestedProjectRoot = opts?.projectRoot ?? requestProjectRoot;
    const mentionedFilesRootForRequest = opts?.mentionedFilesRoot ?? mentionRoot;
    const currentModelState = modelStateRef.current;
    const pendingFamiliarModel =
      currentModelState?.source === "familiar-default" &&
      currentModelState.applicationState === "pending";
    const pendingRuntimeDefault =
      currentModelState?.source === "runtime-default" &&
      currentModelState.applicationState === "pending";
    const pendingModelOverride = pendingModelOverrideRef.current;
    const hasPendingModelOverride = pendingModelOverride !== undefined;
    const modelOverrideForRequest =
      opts?.modelOverride !== undefined
        ? opts.modelOverride
        : hasPendingModelOverride
          ? pendingModelOverride
        : currentModelState?.source === "runtime-default"
          ? ""
          : (currentModelState?.source === "session" || pendingFamiliarModel) &&
              currentModelState.effectiveModel &&
              currentModelState.effectiveModel !== "unknown"
            ? currentModelState.effectiveModel
          : null;
    const modelOverrideScopeForRequest =
      opts?.modelOverrideScope ??
      (opts?.modelOverride !== undefined
        ? modelOverrideForRequest ? "session" as const : undefined
        : hasPendingModelOverride
          ? pendingModelScopeRef.current
        : currentModelState?.source === "runtime-default"
          ? pendingRuntimeDefault && sessionId
            ? "runtime-default" as const
            : "next-message" as const
          : modelOverrideForRequest
            ? pendingFamiliarModel
              ? "next-message" as const
              : "session" as const
            : undefined);
    const resolvedSendOptions: ChatSendOptions = {
      ...opts,
      projectRoot: requestedProjectRoot,
      ...(outgoingMentions.length
        ? { mentionedFilesRoot: mentionedFilesRootForRequest }
        : {}),
      modelOverride: modelOverrideForRequest,
      ...(modelOverrideScopeForRequest
        ? { modelOverrideScope: modelOverrideScopeForRequest }
        : {}),
    };
    if (hasPendingModelOverride) {
      pendingModelOverrideRef.current = undefined;
      pendingModelScopeRef.current = undefined;
    }
    const requestProject =
      requestedProjectRoot === activeProjectRoot
        ? selectedProject
        : chatProjectById(projectIdForRoot(requestedProjectRoot, projects), projects);
    const projectLaunchReadyForRequest = (explicitNoProject && !requestedProjectRoot) || (
      projectsLoadedSuccessfully &&
      !projectsLoading &&
      !projectsError &&
      requestProject?.access !== undefined &&
      Boolean(requestedProjectRoot));
    if (!projectLaunchReadyForRequest) {
      setError(projectLaunchMessage);
      setProjectRootRequired(true);
      raiseDebugError({ code: "project_root_required" });
      setLastFailedSend({
        text: trimmed,
        attachments: outgoingAttachments,
        ...(outgoingMentions.length ? { mentionedFiles: outgoingMentions } : {}),
        ...(opts?.promptOverride ? { promptOverride: opts.promptOverride } : {}),
        options: resolvedSendOptions,
        controls: {
          thinkingEffort: controlsOverride?.thinkingEffort ?? thinkingEffort,
          responseSpeed: controlsOverride?.responseSpeed ?? responseSpeed,
          modelControls: controlsOverride?.modelControls ?? modelControls,
          permissionMode: controlsOverride?.permissionMode ?? effectivePermissionMode,
          ...(controlsOverride?.runtimeHost ?? runtimeHost ? { runtimeHost: (controlsOverride?.runtimeHost ?? runtimeHost) ?? undefined } : {}),
        },
      });
      announce(projectLaunchMessage, "assertive");
      return;
    }
    // Slash commands and other programmatic sends also arrive here. Keep the
    // queue at this boundary (rather than only in the composer click handler)
    // so every harness follows the same sequential path, including runtimes
    // whose busy state has not yet reached React but already own a controller.
    if ((busy || abortRef.current) && !allowBusy) {
      enqueueMessage({
        text,
        attachments: outgoingAttachments,
        mentionedFiles: outgoingMentions,
        options: {
          ...resolvedSendOptions,
          // Programmatic sends (for example /run and /skill) enter here
          // directly rather than through send(), so snapshot their branch at
          // queue time as well. An explicit parent (including null) still
          // wins for regenerate/edit flows.
          parentTurnId:
            opts?.parentTurnId !== undefined ? opts.parentTurnId : (activeLeafId || null),
        },
        controls: {
          thinkingEffort: controlsOverride?.thinkingEffort ?? thinkingEffort,
          responseSpeed: controlsOverride?.responseSpeed ?? responseSpeed,
          modelControls: controlsOverride?.modelControls ?? modelControls,
          permissionMode: controlsOverride?.permissionMode ?? effectivePermissionMode,
          queuedRuntimeHost:
            controlsOverride && "queuedRuntimeHost" in controlsOverride
              ? controlsOverride.queuedRuntimeHost
              : (controlsOverride?.runtimeHost ?? runtimeHost),
        },
      });
      return;
    }

    // Omnigent fleet host chip: create a session on the control plane and open
    // it in Omnigent (does not stream into Cave chat transcript).
    // A queued message must retain even an automatic (null) host choice. The
    // regular controls override remains optional for existing direct sends.
    const fleetHost =
      controlsOverride && "queuedRuntimeHost" in controlsOverride
        ? controlsOverride.queuedRuntimeHost
        : (controlsOverride?.runtimeHost ?? runtimeHost);
    if (isOmnigentHostOptionId(fleetHost) && submitPrompt) {
      const systemBrowserReservation = reserveSystemBrowserUrlWindow();
      let systemBrowserReservationConsumed = false;
      setBusy(true);
      setError(null);
      let started = false;
      try {
        const result = await startOmnigentRunFromBrowser({
          prompt: submitPrompt,
          runtimeHost: fleetHost,
          familiarId: familiar.id,
          title: submitPrompt.slice(0, 80),
          source: "cave-chat",
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setInput("");
        appendSystem(
          `Started Omnigent session ${result.sessionId}. Open: ${result.webUrl}`,
        );
        systemBrowserReservationConsumed = true;
        void openSystemBrowserUrl(result.webUrl, { reservation: systemBrowserReservation });
        announce("Omnigent session started");
        started = true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Omnigent run failed");
      } finally {
        if (!systemBrowserReservationConsumed) {
          cancelSystemBrowserUrlWindow(systemBrowserReservation);
        }
        setBusy(false);
        if (started) drainNextQueuedMessage();
      }
      return;
    }

    const request: FailedSend = {
      text: trimmed,
      attachments: outgoingAttachments,
      ...(outgoingMentions.length ? { mentionedFiles: outgoingMentions } : {}),
      ...(opts?.promptOverride ? { promptOverride: opts.promptOverride } : {}),
      options: resolvedSendOptions,
      controls: {
        thinkingEffort: controlsOverride?.thinkingEffort ?? thinkingEffort,
        responseSpeed: controlsOverride?.responseSpeed ?? responseSpeed,
        modelControls: controlsOverride?.modelControls ?? modelControls,
        permissionMode: controlsOverride?.permissionMode ?? effectivePermissionMode,
        ...(controlsOverride?.runtimeHost ?? runtimeHost ? { runtimeHost: (controlsOverride?.runtimeHost ?? runtimeHost) ?? undefined } : {}),
      },
    };
    const projectlessSend = explicitNoProject && !requestedProjectRoot;
    const projectRootForRequest = requestedProjectRoot;
    sendGenerationRef.current += 1;
    setBusy(true);
    setError(null);
    setDebugError(null);
    setLastFailedSend(null);
    setAccessRefusal(null);
    setProjectAccessRoot(null);
    setProjectsFixNeeded(false);
    setFolderConfirm(null);
    setPrivateStateProjectRoot(null);
    setProjectRootRequired(false);
    setEarlierRunSessionId(null);
    setEarlierRunId(null);
    earlierRunErrorVersionRef.current += 1;
    const initialLiveSessionId = currentSessionRef.current;
    liveSessionIdRef.current = initialLiveSessionId;
    const runId = crypto.randomUUID();
    creationRefreshStateRef.current = onSendStart(creationRefreshStateRef.current, runId, initialLiveSessionId);
    // Register this run as the displayed owner for both new and resumed chats.
    // Unmount/thread-switch cleanup clears the slot before a late replacement
    // can promote into a different compose.
    displayedCreationRunIdRef.current = runId;
    setHistoryState("loaded");

    // Explicit parentTurnId (including null = root) wins; only fall back to the
    // current leaf when the caller did not specify a branch point at all.
    const resolvedParentId =
      opts?.parentTurnId !== undefined ? opts.parentTurnId : (activeLeafId || null);
    const now = new Date().toISOString();
    const userTurn: Turn = {
      id: crypto.randomUUID(),
      parentId: resolvedParentId,
      role: "user",
      text: trimmed,
      ...(outgoingAttachments.length ? { attachments: outgoingAttachments } : {}),
      ...(Object.keys(controlsOverride?.modelControls ?? modelControls).length
        ? { modelControls: controlsOverride?.modelControls ?? modelControls }
        : {}),
      ...(modelOverrideScopeForRequest === "runtime-default" ||
      (modelOverrideScopeForRequest === "next-message" && modelOverrideForRequest === "")
        ? { modelOverrideScope: "runtime-default" as const }
        : {}),
      createdAt: now,
    };
    const assistantId = crypto.randomUUID();
    const assistantTurn: Turn = {
      id: assistantId,
      persistedTurnId: null,
      parentId: userTurn.id,
      role: "assistant",
      text: "",
      pending: true,
      lifecycle: "queued",
      createdAt: now,
      tools: [],
      progress: [
        { id: "queued", label: "Queued request", status: "done", createdAt: now },
        { id: "connect", label: "Connecting to chat bridge", status: "running", createdAt: now },
      ],
    };
    const controller = new AbortController();
    currentStreamHealthRunIdRef.current = runId;
    let generationStreamHealth = applyStreamHealthAction({
      type: "connect",
      runId,
      at: new Date().toISOString(),
    });
    const attentionSettlement = createChatAttentionSettlementTracker({
      operationId: runId,
      operationController: controller,
      externalSettlements: externallySettledChatAttentionControllers,
      settleProjection: (sessionId, operationId, outcome) => {
        emitChatAttentionSettlement(sessionId, operationId, outcome);
      },
      reconcileCanonicalSessions: () => onSessionsChangedRef.current?.(),
    });
    adoptedPendingAttentionSettlementOwners.register(controller, attentionSettlement);
    // `sessionId` mutates to the server-assigned id as events arrive;
    // `originSessionId` stays the thread this generation started on, so a
    // background generation (user switched threads mid-stream) can tell it no
    // longer owns the displayed view and must not adopt its late session id.
    const liveGeneration: LiveStreamGeneration = {
      sessionId: initialLiveSessionId,
      originSessionId: initialLiveSessionId,
      sessionAliases: new Set(initialLiveSessionId ? [initialLiveSessionId] : []),
      controller,
      runId,
      responseText: createCanonicalResponseBuffer(),
      clearWatermark: now,
      streamHealth: () => generationStreamHealth,
      markAttentionCleared: (sessionId) => {
        attentionSettlement.markAttentionCleared(sessionId);
      },
      markPersistenceConfirmed: () => {
        attentionSettlement.markPersistenceConfirmed();
        submission?.onPersisted();
      },
      reconcileCanonicalSessions: () => {
        attentionSettlement.reconcileNow();
      },
    };
    const accessGuard = createChatStreamAccessGuard(controller, () => liveGeneration.sessionAliases);
    const publishStreamHealth = (
      action: Exclude<
        ChatStreamHealthAction,
        { type: "hydrate" } | { type: "connect" } | { type: "reset" }
      >,
    ) => {
      if (accessGuard.revoked()) return;
      generationStreamHealth = chatStreamHealthReducer(generationStreamHealth, action);
      if (liveGeneration.sessionId) {
        const metadata = {
          runId,
          streamHealth: generationStreamHealth,
        };
        if (action.type === "event") {
          stageLiveChatGenerationMetadata(liveGeneration.sessionId, metadata);
        } else {
          publishLiveChatGenerationMetadata(liveGeneration.sessionId, metadata);
        }
      }
      if (currentStreamHealthRunIdRef.current !== runId) return;
      const displayedSessionId = currentSessionRef.current;
      const generationOwnsDisplayedThread =
        displayedSessionId === liveGeneration.sessionId ||
        (liveGeneration.sessionId == null &&
          displayedSessionId === liveGeneration.originSessionId);
      if (!generationOwnsDisplayedThread) return;
      applyStreamHealthAction({
        type: "hydrate",
        health: generationStreamHealth,
      });
    };
    let pendingStreamHealthEvent: { cursor: number; at: string } | null = null;
    const flushPendingStreamHealthEvent = () => {
      const latest = pendingStreamHealthEvent;
      pendingStreamHealthEvent = null;
      if (!latest) return;
      publishStreamHealth({
        type: "event",
        cursor: latest.cursor,
        at: latest.at,
      });
    };
    // Coalesce assistant_chunk frames (~one per token → one React commit per
    // token) into one applyAssistantChunk per CHUNK_FLUSH_MS window. Declared
    // outside the try so the catch (abort/error) can flush buffered text
    // before it derives labels from t.text (cave-w50e).
    const chunkCoalescer = createChunkCoalescer({
      flushMs: CHUNK_FLUSH_MS,
      apply: (text) => {
        if (accessGuard.revoked()) return;
        flushPendingStreamHealthEvent();
        applyAssistantChunk(text, assistantId, liveGeneration);
      },
    });
    const flushStreamUpdates = () => {
      chunkCoalescer.flush();
      flushPendingStreamHealthEvent();
    };
    let sawDone = false;
    let streamFailed = false;
    let needsTranscriptResync = false;
    abortRef.current = controller;
    stopKeysRef.current = { runId, sessionId: initialLiveSessionId ?? null };
    streamOwnerRef.current = true;
    refetchOnSettleRef.current = null;
    const nextTurns = [...turnsRef.current, userTurn, assistantTurn];
    turnsRef.current = nextTurns;
    setTurns(nextTurns);
    setActiveLeafId(assistantTurn.id);
    if (liveGeneration.sessionId) {
      recordLiveChatGeneration({
        sessionId: liveGeneration.sessionId,
        controller,
        turns: nextTurns,
        activeLeafId: assistantTurn.id,
        updatedAt: Date.now(),
        runId,
        streamHealth: generationStreamHealth,
        clearWatermark: now,
      });
    }
    const bridgeWaitNotice = setTimeout(() => {
      if (abortRef.current !== controller || controller.signal.aborted || accessGuard.revoked()) return;
      upsertTurnProgress(assistantId, {
        id: "connect",
        label: "Still waiting for the chat bridge",
        status: "running",
      }, liveGeneration.sessionId, liveStreamMetadata(liveGeneration));
    }, CHAT_BRIDGE_WAIT_NOTICE_MS);
    try {
      setAssistantLifecycle(
        assistantId,
        "connecting",
        liveGeneration.sessionId,
        { runId, streamHealth: generationStreamHealth },
      );
      // The on-disk conversation is about to change; a cached pre-send payload
      // must not be painted on a later revisit of this thread.
      if (liveGeneration.sessionId) invalidateConversation(liveGeneration.sessionId);
      if (liveGeneration.sessionId) {
        emitAttentionClear(liveGeneration.sessionId, runId, liveGeneration.clearWatermark);
        attentionSettlement.markAttentionCleared(liveGeneration.sessionId);
      }
      const res = await fetch("/api/chat/send", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          familiarId: familiar.id,
          prompt: submitPrompt,
          runId,
          ...(outgoingAttachments.length ? { attachments: stripPreviewOnlyAttachmentFieldsKeepingImages(outgoingAttachments) } : {}),
          ...(origin ? { origin } : {}),
          sessionId: liveGeneration.sessionId,
          ...(startNewConversation ? { startNewConversation: true } : {}),
          ...(projectlessSend ? { noProject: true } : { projectRoot: projectRootForRequest }),
          modelControls: controlsOverride?.modelControls ?? modelControls,
          // Send the selected access level; the server refuses unsupported modes.
          permissionMode: controlsOverride?.permissionMode ?? effectivePermissionMode,
          // Composer Host chip: only an explicit pick rides; the server
          // resolves it against the registered-host registry fail-closed.
          ...(fleetHost ? { runtimeHost: fleetHost } : {}),
          // Forward the picked model explicitly so it reaches `coven run
          // --model` for THIS turn — don't rely on the PATCH to model-state
          // having persisted to the conversation file before this send (a
          // race). A no-session familiar pick uses next-message scope so the
          // first turn is deterministic without pinning the new chat; the
          // familiar PATCH supplies inheritance for later turns.
          ...(modelOverrideScopeForRequest === "runtime-default"
            ? { modelOverrideScope: "runtime-default" as const }
            : modelOverrideScopeForRequest === "next-message" && modelOverrideForRequest === ""
              ? {
                  modelOverride: "",
                  modelOverrideScope: "next-message" as const,
                }
              : modelOverrideForRequest && modelOverrideScopeForRequest
            ? {
                modelOverride: modelOverrideForRequest,
                modelOverrideScope: modelOverrideScopeForRequest,
              }
            : {}),
          // CHAT-D1-04: @-mentioned repo files ride with the root they are
          // relative to — resumed sessions don't resend projectRoot above.
          ...(outgoingMentions.length && mentionedFilesRootForRequest
            ? {
                mentionedFiles: outgoingMentions.slice(0, MAX_FILE_MENTIONS),
                mentionedFilesRoot: mentionedFilesRootForRequest,
              }
            : {}),
          // Branching: when regenerating or re-editing from a non-leaf
          // position, send the explicit parent so the server builds the new
          // turn off the right node rather than defaulting to the current
          // active leaf.
          ...(opts?.parentTurnId !== undefined ? {
            parentTurnId: turnsRef.current.find((turn) => turn.id === opts.parentTurnId)?.persistedTurnId
              ?? opts.parentTurnId,
          } : {}),
        }),
        signal: controller.signal,
      });
      clearTimeout(bridgeWaitNotice);
      // Read the refusal body once, before any branch below consumes it.
      const refusalBody = res.ok
        ? null
        : await res.clone().json().catch(() => null) as { code?: unknown; error?: unknown } | null;
      const refusalCode = refusalBody?.code;
      // A read-only project refuses a Build turn with 403, but the familiar can
      // still read this chat's project: nothing was revoked, so the transcript
      // and the retry stay (#6445).
      const accessLevelRefusal = refusalCode === "project_write_access_required";
      // A workspace grant can change after opening a draft. Let the author
      // keep that draft and retry with another authorized project.
      const firstSendRefusal = res.status === 403 && selectedProject?.workspaceFamiliarIds?.includes(familiar.id) && liveGeneration.sessionId === null
        ? refusalBody
        : null;
      const workspaceProjectRequired = firstSendRefusal?.code === "project_access_denied";
      if (accessGuard.revoked()) return;
      controller.signal.throwIfAborted();
      if ((res.status === 401 || (res.status === 403 && !workspaceProjectRequired)) && !accessLevelRefusal) {
        invalidateChatAccess({ sessionId: liveGeneration.sessionId ?? undefined, reason: "denied" });
        // Keep the existing project repair action, without retaining the
        // rejected prompt as a retryable send or repainting its transcript.
        if (res.status === 403) {
          const message = await chatBridgeFailureMessage(res);
          if (/project_access_denied|project access denied|not registered/i.test(message)
            && currentSessionRef.current === liveGeneration.sessionId) {
            const failingRoot = (activeProjectRoot || session?.project_root || projectRoot || "").trim();
            setProjectAccessRoot(failingRoot || null);
          }
        }
      }
      if (accessGuard.revoked()) return;
      if (!res.ok) {
        const refusal = res.status === 409
          ? await res.clone().json().catch(() => null) as { blockingRunId?: unknown; code?: unknown; projectId?: unknown } | null
          : null;
        const message = await chatBridgeFailureMessage(res);
        let surfacedMessage = message;
        if (workspaceProjectRequired && typeof firstSendRefusal?.error === "string") {
          surfacedMessage = firstSendRefusal.error;
        }
        // Resending a model the server refused can only be refused again, so
        // Retry follows the composer and the composer catches up (#6419).
        const modelRefused = /model_runtime_mismatch|unsupported_model_override/.test(message);
        setLastFailedSend(modelRefused ? forgetFailedSendModel(request) : request);
        if (modelRefused) void refreshModelState();
        // A 403 here is the project-access gate: the chat's cwd belongs to no
        // registered project the familiar can reach. Capture that cwd so the
        // error strip can offer a one-click "register + grant, then retry".
        if (
          res.status === 403 &&
          /project_access_denied|project access denied|not registered/i.test(message)
        ) {
          const failingRoot = (activeProjectRoot || session?.project_root || projectRoot || "").trim();
          setProjectAccessRoot(failingRoot || null);
        }
        // A 400 with project_root_unavailable means the folder itself is gone
        // (moved/deleted). The server's internal phrasing ("refusing to start a
        // homedir-scoped fallback session") is jargon, and Retry can never
        // succeed — swap in actionable copy + an Open-projects fix (cave-ivcc).
        if (res.status === 400 && /project_root_unavailable|projectRoot does not exist/i.test(message)) {
          const missingRoot = (activeProjectRoot || session?.project_root || projectRoot || "").trim();
          setProjectsFixNeeded(true);
          surfacedMessage =
            missingRoot
              ? `This chat's project folder is missing (${missingRoot}) — it may have been moved or deleted. Open Projects to fix its path, or pick a different project for this chat.`
              : "This chat's project folder is missing — it may have been moved or deleted. Open Projects to fix its path, or pick a different project for this chat.";
        }
        // The project's folder needs a person to confirm it (#6215): never
        // confirmed since folder pinning, or it now resolves somewhere else.
        // The server's copy names the project and the fix.
        if (
          res.status === 409 &&
          (refusal?.code === "project_root_unconfirmed" || refusal?.code === "project_root_moved")
        ) {
          const folderProjectId = refusedUnconfirmedProjectId(refusal);
          setProjectsFixNeeded(!folderProjectId);
          surfacedMessage = refusal.code === "project_root_moved"
            ? "This project’s folder now resolves somewhere else. Confirm its folder in project settings before starting chat."
            : folderProjectId
              ? confirmFolderInPlaceMessage()
              : "Confirm this project’s folder in project settings before starting chat. Projects added before folder pinning need this once.";
          setFolderConfirm(folderProjectId ? { projectId: folderProjectId, message: surfacedMessage } : null);
        }
        // Missing, unregistered, and newly revoked project contexts all need a
        // fresh choice. Retry alone cannot repair them, so route every stable
        // launch code through the same familiar-scoped picker and retry the
        // preserved message only after a valid selection (cave-yjnr).
        if (
          (res.status === 400 || res.status === 403) &&
          /project_root_required|project_not_registered|project_access_denied|projectRoot is required/i.test(
            message,
          )
        ) {
          setProjectRootRequired(true);
          if (!workspaceProjectRequired) {
            surfacedMessage =
              "This chat can’t run in its current project. Choose a project this familiar can access below and your message will be retried there.";
          }
          reloadProjects();
        }
        // Access refusals get an in-place action that can clear them (#6445).
        if (isAccessRefusalCode(refusalCode)) {
          setAccessRefusal({ code: refusalCode, requested: request.controls?.permissionMode ?? effectivePermissionMode });
          if (refusalCode === "project_write_access_required") {
            const projectName = requestProject?.name;
            surfacedMessage = projectName
              ? `${projectName} is read only for ${familiar.display_name}, so this Build turn didn't run. Give write access, or retry in Explore.`
              : `This project is read only for ${familiar.display_name}, so this Build turn didn't run. Retry in Explore, or give write access in Projects.`;
          }
        }
        // The server refused a second live turn for this chat. Nothing was
        // launched; the message is kept for Retry once the earlier run ends.
        if (res.status === 409 && /chat_run_active/.test(message) && liveGeneration.sessionId) {
          setEarlierRunSessionId(liveGeneration.sessionId);
          const blockingRunId = typeof refusal?.blockingRunId === "string" && refusal.blockingRunId.trim()
            ? refusal.blockingRunId : null;
          setEarlierRunId(blockingRunId);
          surfacedMessage = blockingRunId
            ? "This chat is still running an earlier turn, so your message was not sent. Stop the earlier turn, or wait for it to finish, then retry."
            : "This chat is still running an earlier turn, so your message was not sent. Wait for it to finish, then retry.";
        }
        // The message names the folder and the grant behind it; Projects is
        // where a project's grant changes.
        const overlapRefusal = refusal as {
          error?: unknown;
          reason?: unknown;
          overlap?: { source?: unknown; root?: unknown } | null;
        } | null;
        if (res.status === 409 && overlapRefusal?.reason === "cave_private_state_overlap") {
          if (typeof overlapRefusal.error === "string" && overlapRefusal.error.trim()) surfacedMessage = overlapRefusal.error;
          if (overlapRefusal.overlap?.source === "project" && typeof overlapRefusal.overlap.root === "string") {
            setPrivateStateProjectRoot(overlapRefusal.overlap.root);
          }
        }
        setError(surfacedMessage);
        upsertTurnProgress(assistantId, {
          id: "connect",
          label: `Chat bridge rejected the request: ${message}`,
          status: "error",
        }, liveGeneration.sessionId, liveStreamMetadata(liveGeneration));
        markAssistantError(
          assistantId,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        // A local session refused before anything ran (#6095): the message
        // above is Cave's own copy and the whole reason.
        raiseDebugError({
          turnId: assistantId,
          code: `HTTP ${res.status}`,
          ...(isLocalCodexRefusalCode(refusal?.code) ? { localRefusal: refusal.code } : {}),
        });
        publishStreamHealth({
          type: "degrade",
          at: new Date().toISOString(),
          error: conciseStreamError(surfacedMessage, "Chat bridge request failed"),
        });
        return;
      }
      if (!res.body) {
        const message = "Chat bridge response did not include a stream";
        setError(message);
        setLastFailedSend(request);
        upsertTurnProgress(assistantId, {
          id: "connect",
          label: message,
          status: "error",
        }, liveGeneration.sessionId, liveStreamMetadata(liveGeneration));
        markAssistantError(
          assistantId,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        raiseDebugError({ turnId: assistantId, code: "NO_STREAM" });
        publishStreamHealth({
          type: "degrade",
          at: new Date().toISOString(),
          error: message,
        });
        return;
      }

      upsertTurnProgress(assistantId, {
        id: "connect",
        label: "Connected to chat bridge",
        status: "done",
      }, liveGeneration.sessionId, liveStreamMetadata(liveGeneration));
      let cursor = 0;
      const applyStreamEvent = (ev: StreamEvent, eventCursor: number | null) => {
        if (accessGuard.revoked()) return;
        if (eventCursor != null) {
          cursor = Math.max(cursor, eventCursor);
          pendingStreamHealthEvent = { cursor, at: new Date().toISOString() };
        }
        if (ev.kind === "done") {
          sawDone = true;
          streamFailed = Boolean(ev.isError);
        } else if (ev.kind === "error") {
          streamFailed = true;
        }
        if (ev.kind === "assistant_chunk") {
          // Hot path: buffer instead of committing per token.
          chunkCoalescer.push(ev.text);
        } else {
          // Ordering: buffered text must land before any progress /
          // attachment / done record derived from later frames.
          chunkCoalescer.flush();
          flushPendingStreamHealthEvent();
          // The resume route emits this marker when the bounded event ring
          // dropped output before our cursor. We can render the remaining tail,
          // but must still rehydrate after settle to restore the missing middle.
          if (ev.kind === "progress" && ev.id === "resume-gap") {
            needsTranscriptResync = true;
            publishStreamHealth({ type: "gap", at: new Date().toISOString() });
          }
          handleEvent(ev, assistantId, request, liveGeneration);
        }
      };
      let initialStreamError = "Initial stream ended before completion";
      try {
        const initial = await consumeChatSse(res.body, applyStreamEvent);
        cursor = Math.max(cursor, initial.cursor);
        sawDone = sawDone || initial.sawDone;
      } catch (error) {
        // The bridge records every event in its run buffer. A dropped native
        // WebView stream is recoverable; only rethrow an intentional Stop.
        if (controller.signal.aborted) throw error;
        initialStreamError = conciseStreamError(error, "Initial stream failed");
      }

      let recoveryError: string | null = null;
      if (!sawDone && !controller.signal.aborted) {
        flushStreamUpdates();
        publishStreamHealth({
          type: "resume",
          at: new Date().toISOString(),
          error: initialStreamError,
        });
        try {
          const recovery = await fetch(
            `/api/chat/stream?runId=${encodeURIComponent(runId)}&cursor=${cursor}`,
            { cache: "no-store", signal: controller.signal },
          );
          if (recovery.status === 401 || recovery.status === 403) {
            invalidateChatAccess({ sessionId: liveGeneration.sessionId ?? undefined, reason: "denied" });
          }
          if (accessGuard.revoked()) return;
          if (recovery.ok && recovery.body) {
            const resumed = await consumeChatSse(recovery.body, applyStreamEvent, cursor);
            cursor = Math.max(cursor, resumed.cursor);
            sawDone = sawDone || resumed.sawDone;
          } else {
            recoveryError = recovery.ok
              ? "Recovery stream unavailable (missing response body)"
              : `Recovery stream unavailable (HTTP ${recovery.status})`;
          }
        } catch (error) {
          if (controller.signal.aborted) throw error;
          recoveryError = conciseStreamError(error, "Recovery stream failed");
        }
      }
      flushStreamUpdates();
      if (sawDone) {
        publishStreamHealth({ type: "settle", at: new Date().toISOString() });
      } else if (!controller.signal.aborted) {
        // The buffer can have been reaped after the server persisted its reply
        // (or the server may have restarted). Re-run history loading once this
        // owner releases its live snapshot so the screen still catches up.
        needsTranscriptResync = true;
        publishStreamHealth({
          type: "degrade",
          at: new Date().toISOString(),
          error: recoveryError ?? initialStreamError,
        });
      }
    } catch (err) {
      if (accessGuard.revoked()) return;
      // Apply any buffered streamed text FIRST — the handlers below read
      // t.text (e.g. the cancelled fallback label) and must see all of it.
      flushStreamUpdates();
      if ((err as Error)?.name === "AbortError" && sawDone) {
        publishStreamHealth({ type: "settle", at: new Date().toISOString() });
      } else if ((err as Error)?.name === "AbortError") {
        publishStreamHealth({ type: "stop", at: new Date().toISOString() });
        updateLiveTurns((prev) =>
          prev.map((t) =>
            t.id === assistantId
              ? {
                  ...t,
                  pending: false,
                  tools: settleToolObservations(t.tools),
                  lifecycle: "cancelled",
                  text: t.text || "(cancelled)",
                  progress: settleRunningProgress(
                    upsertProgressEvent(t.progress, {
                      id: "cancelled",
                      label: "Cancelled by user",
                      status: "error",
                    }),
                    "error",
                  ),
                }
              : t,
          ),
          assistantId,
          undefined,
          liveGeneration.sessionId,
          { runId, streamHealth: generationStreamHealth },
        );
      } else {
        const message = conciseStreamError(err, "send failed");
        setError(message);
        setLastFailedSend(request);
        markAssistantError(
          assistantId,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        raiseDebugError({ turnId: assistantId });
        publishStreamHealth({
          type: "degrade",
          at: new Date().toISOString(),
          error: message,
        });
      }
    } finally {
      clearTimeout(bridgeWaitNotice);
      accessGuard.dispose();
      attentionSettlement.reconcileIfNeeded();
      // All terminal exits — HTTP rejection, missing body, exhausted recovery,
      // abort, and stream exceptions — reach here. Calling
      // onCreationRunTerminated unconditionally is safe: it removes only
      // unbound pending entries and preserves bound session retry ones.
      creationRefreshStateRef.current = onCreationRunTerminated(creationRefreshStateRef.current, liveGeneration.runId);
      // Always retire THIS generation's registry entry (keyed by session).
      clearLiveChatGenerationAliases(liveGeneration.sessionAliases, runId);
      if (!accessGuard.revoked() && needsTranscriptResync && liveGeneration.sessionId === currentSessionRef.current) {
        setHistoryRetryKey((k) => k + 1);
      }
      // But only tear down the SHARED stream wiring if we still own it. After a
      // thread switch + a second send, a settling *background* stream must not
      // null the newer stream's abort controller / stop keys or re-enable the
      // composer — otherwise the newer response's Stop button goes dead and the
      // composer falsely unlocks mid-stream. `controller` is this send's own
      // AbortController (assigned to abortRef.current when the stream started).
      if (abortRef.current === controller) {
        streamOwnerRef.current = false;
        abortRef.current = null;
        stopKeysRef.current = { runId: null, sessionId: null };
        setBusy(false);
        // Deliver exactly one follow-up only after a natural, successful
        // completion. Failed and deliberately stopped turns leave the queue
        // intact, so a correction never runs unexpectedly after a bad turn.
        if (sawDone && !streamFailed && !controller.signal.aborted) {
          drainNextQueuedMessage();
        }
      }
    }
  };

  sendQueuedMessageRef.current = (message) =>
    sendRaw(
      message.text,
      message.attachments,
      message.mentionedFiles,
      message.options,
      message.controls,
      true,
    );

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

  // Stop an earlier run of this chat that the server still holds but this
  // view does not track (409 chat_run_active). A stopping run no longer
  // blocks a new turn, so Retry can send the preserved message.
  const stopEarlierRun = async () => {
    const sessionId = earlierRunSessionId;
    const runId = earlierRunId;
    if (!sessionId || !runId) return;
    const errorVersion = ++earlierRunErrorVersionRef.current;
    setEarlierRunSessionId(null);
    setEarlierRunId(null);
    try {
      const res = await fetch("/api/chat/stop", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runId }),
      });
      const json = (await res.json().catch(() => null)) as { stopped?: unknown; queued?: unknown } | null;
      if (!res.ok || typeof json?.stopped !== "boolean") {
        throw new Error("Stop was not confirmed");
      }
      if (currentSessionRef.current !== sessionId || earlierRunErrorVersionRef.current !== errorVersion) return;
      const outcome = json?.stopped === true
        ? "Stopped the earlier turn. Retry to send your message."
        : json.queued === true
          ? "Stop requested for the earlier turn. Retry to send your message."
          : "The earlier turn has already ended. Retry to send your message.";
      setError(outcome);
      announce(outcome, "polite");
    } catch {
      if (currentSessionRef.current !== sessionId || earlierRunErrorVersionRef.current !== errorVersion) return;
      setEarlierRunSessionId(sessionId);
      setEarlierRunId(runId);
      const outcome = "Couldn’t confirm that the earlier turn stopped. Try again in a moment.";
      setError(outcome);
      announce(outcome, "polite");
    }
  };

  function currentSendControls(): ChatSendControls {
    return {
      thinkingEffort,
      responseSpeed,
      modelControls,
      permissionMode: effectivePermissionMode,
      ...(runtimeHost ? { runtimeHost } : {}),
    };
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
      optionOverrides ? { ...savedOptions, ...optionOverrides } : savedOptions,
      controlOverrides
        ? { ...(lastFailedSend.controls ?? currentSendControls()), ...controlOverrides }
        : lastFailedSend.controls,
    );
  }

  // In-place access actions (#6445). Each is an explicit press; none runs
  // from model output, and a grant is confirmed in the UI first.
  const accessProject =
    selectedProject?.access ? selectedProject : null;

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

  function buildThisPlan() {
    if (busy) return;
    setChatAccess("full");
    announce("This chat now uses Build. Sending the plan to build.", "polite");
    void sendRaw(BUILD_PLAN_PROMPT, [], [], undefined, { ...currentSendControls(), permissionMode: "full" });
    keepFocusInChat();
  }

  async function grantChatProjectWrite(retry: boolean) {
    const project = accessProject;
    if (!project || accessActionBusy) return;
    setAccessActionBusy(true);
    try {
      const undo = await grantProjectAccess(fetch, {
        familiarId: familiar.id,
        familiarName: familiar.display_name,
        projectId: project.id,
        projectName: project.name,
      }, "write");
      priorChatAccessRef.current = chatAccessOverride;
      setGrantUndo(undo);
      reloadProjects();
      setChatAccess("full");
      setAccessRefusal(null);
      announce(`${familiar.display_name} can now change files in ${project.name}.`, "polite");
      if (retry) retryFailedSend(undefined, { permissionMode: "full" });
    } catch (failure) {
      const message = `Couldn't change ${familiar.display_name}'s access: ${failure instanceof Error ? failure.message : "the request failed"}`;
      setError(message);
      announce(message, "assertive");
    } finally {
      setAccessActionBusy(false);
    }
  }

  async function undoChatGrant() {
    const undo = grantUndo;
    if (!undo || accessActionBusy) return;
    const pressed = focusedAccessControl();
    setAccessActionBusy(true);
    try {
      await undoProjectGrant(fetch, undo);
      setGrantUndo(null);
      setChatAccess(priorChatAccessRef.current);
      priorChatAccessRef.current = null;
      reloadProjects();
      announce(`Undid ${undo.familiarName}'s write access to ${undo.projectName}.`, "polite");
      keepFocusInChat(pressed);
    } catch (failure) {
      // Someone changed the grant after this one: Undo no longer applies.
      if (failure instanceof GrantChangeError && failure.code === "grant_changed") {
        setGrantUndo(null);
        priorChatAccessRef.current = null;
        keepFocusInChat(pressed);
      }
      const message = `Couldn't undo the access change: ${failure instanceof Error ? failure.message : "the request failed"}`;
      setError(message);
      announce(message, "assertive");
    } finally {
      setAccessActionBusy(false);
    }
  }

  function retryLastSend() {
    retryFailedSend();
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
    try {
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
    } finally {
      setConfirmingFolder(false);
    }
  };

  // Recovery for a harness/runtime failure: before a session exists, rebind
  // the familiar to the chosen adapter via /api/config, then retry the send.
  // Existing conversations are pinned to their persisted harness.
  const switchingHarnessRef = useRef(false);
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
    try {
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
        setError(`Could not switch harness (${res.status}). Try again from the composer's runtime picker.`);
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
    } catch {
      setError("Could not switch harness. Try again from the composer's runtime picker.");
    } finally {
      switchingHarnessRef.current = false;
    }
  }

  // Recovery for a 403 project-access failure: register the chat's cwd as a
  // Cave project and grant it to this familiar (both user-initiated writes the
  // server accepts), then retry the send. The daemon re-reads projects/grants
  // from disk, so the same request now clears the gate.
  async function handleAddProject() {
    const root = projectAccessRoot;
    if (!root || addingProject) return;
    setAddingProject(true);
    try {
      const result = await addChatProject({
        root,
        familiarId: familiar?.id ?? null,
        createProject,
        createProjectOrThrow,
        existingProjectId: projectIdForRoot(root, projects),
      });
      if (result.ok) {
        reloadProjects();
        setProjectAccessRoot(null);
        setError(null);
        retryLastSend();
      } else {
        setError(`Could not add project: ${result.error}`);
      }
    } finally {
      setAddingProject(false);
    }
  }

  // Recovery for a 400 project_root_required failure: the chat has no root
  // anywhere. Adopt the picked project as this chat's selection and re-send
  // the failed message explicitly rooted there (the explicit opts.projectRoot
  // sidesteps the stale requestProjectRoot closure of this render).
  function handlePickProjectFix(projectId: string) {
    if (busy) return;
    const project = chatProjectById(projectId, projects);
    if (!project?.access) return;
    const failed = lastFailedSend;
    setProjectIdDraft(projectId);
    setProjectRootRequired(false);
    setError(null);
    setDebugError(null);
    setLastFailedSend(null);
    // A client-blocked composer send keeps its draft in place; choosing a
    // project only repairs context. Server failures already captured a retry
    // payload and may resume immediately in the newly authorized root.
    if (!failed) return;
    void sendRaw(
      failed.text,
      failed.attachments,
      failed.mentionedFiles ?? [],
      {
        ...failed.options,
        projectRoot: project.root,
        ...(failed.promptOverride ? { promptOverride: failed.promptOverride } : {}),
      },
      failed.controls,
    );
  }

  // CHAT-D6-01: edit-and-resend. Loads a user turn's text into the composer so
  // the user can revise and send it as a NEW message — append semantics, no
  // truncation/forking (that's D6-03: the harness session keeps its own
  // server-side context, so locally rewriting the transcript would lie on
  // reload). A non-empty draft is never silently destroyed: we only prefill
  // when the composer is empty, and always hand focus back to it.
  // When the edited turn is the LAST user turn on the active path, the next
  // send will branch from its parent (creating a sibling instead of a child).
  function editTurnInComposer(turn: Turn) {
    setInput((current) => (current.trim() ? current : turn.text));
    const lastUser = [...activePath].reverse().find((t) => t.role === "user");
    if (lastUser?.id === turn.id) setPendingBranchParent(turn.parentId ?? null);
    inputRef.current?.focus();
  }

  // Reply to Chat: stage a turn as the quoted target for the next message. The
  // quote rides INTO the outgoing prompt (buildQuotedPrompt) at send time so
  // the model sees what's being replied to and it persists across reload — the
  // composer just shows a dismissible chip until then. Assistant turns quote
  // only the visible prose (not hidden reasoning); the draft is never touched.
  function replyToTurn(turn: Turn, quote?: string) {
    const author =
      turn.role === "assistant"
        ? familiar.display_name
        : turn.role === "system"
          ? "System"
          // Read at call time: this closure reaches rows through a memo
          // comparator that ignores callback identity, so a captured hook
          // value could go stale (chat-view memo notes below).
          : userDisplayName(readUserProfileSnapshot()?.profile);
    const source = chatTurnVisibleText(turn);
    // A quote is a passage the reader selected inside the Expand reader; with
    // none, the whole turn is the subject, exactly as the Reply action means.
    const snippet = buildReplySnippet(quote ?? source);
    if (!snippet) return;
    setReplyTarget({ turnId: turn.id, author, snippet });
    inputRef.current?.focus();
  }

  /** Build the Reply action for a settled, non-empty turn (undefined hides it). */
  function replyFor(turn: Turn): (() => void) | undefined {
    if (turn.pending) return undefined;
    // Cache the expensive replyable decision by the stable turn ref (see
    // `replyableTurnCache`); rebuild the cheap closure fresh so it never
    // captures a stale `replyToTurn`.
    let canReply = replyableTurnCache.get(turn);
    if (canReply === undefined) {
      const source = chatTurnVisibleText(turn);
      canReply = source.trim().length > 0;
      replyableTurnCache.set(turn, canReply);
    }
    return canReply ? () => replyToTurn(turn) : undefined;
  }

  /** Ask about a passage selected in the Expand reader — the same quoted-reply
   *  target the Reply action stages, narrowed to the selection. Gated like
   *  Reply so it is absent wherever quoting the turn is. */
  function askAboutFor(turn: Turn): ((quote: string) => void) | undefined {
    return replyFor(turn) ? (quote: string) => replyToTurn(turn, quote) : undefined;
  }

  // CHAT-D6-02: regenerate. Re-sends the PRECEDING user turn (text +
  // attachments) through the normal guarded sendRaw path as a new turn pair.
  // Returns undefined (action hidden) while busy, on pending turns, on
  // assistant turns with no preceding user turn (e.g. system-injected), and
  // on assistant turns that are NOT the last on the active path (only the tip
  // gets a regenerate button so earlier branches keep their settled answers).
  /** The user turn that produced this answer: the nearest `user` turn before it
   *  on the active path. Both the Regenerate action and the reader's "You asked"
   *  card key off this, so it lives in one place — a second copy of the walk is
   *  a second thing to get wrong when branching changes. */
  function precedingUserTurn(turn: Turn): Turn | undefined {
    const idx = activePath.findIndex((t) => t.id === turn.id);
    if (idx < 0) return undefined;
    for (let j = idx - 1; j >= 0; j -= 1) {
      const candidate = activePath[j];
      if (candidate && candidate.role === "user") return candidate;
    }
    return undefined;
  }

  /** What the reader echoes above the answer. Display only, so it is NOT gated
   *  on being the tip or on `busy` the way rerunning is — every settled answer
   *  had a prompt, and showing it is always honest. */
  function readerPromptFor(turn: Turn): { text: string; createdAt?: string } | undefined {
    if (turn.role !== "assistant" || turn.pending) return undefined;
    const prevUser = precedingUserTurn(turn);
    const text = prevUser?.text?.trim();
    return text ? { text, createdAt: prevUser?.createdAt } : undefined;
  }

  /** Rerun this turn from an EDITED prompt. Same send path, attachments, model
   *  request and controls as Regenerate — only the text differs — and the same
   *  `parentTurnId`, so the new answer lands as a sibling rather than appending.
   *  That is what the design means by "replaces the answer below".
   *  Gated exactly as regenerateFor is: a rerun mutates the thread. */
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
    // null parentId (root user turn) must be forwarded as null, not undefined,
    // so the regenerated answer becomes a root sibling rather than appending.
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
    // configured phrase is a command — halt the turn (same path as the Stop
    // button) instead of leaving the draft stranded behind the busy bail.
    if (busy && matchesStopPhrase(text, readStopPhrase())) {
      cancelSend();
      setInput("");
      clearDraft();
      return;
    }
    if (!firstUse.ensureIntroduction()) return;
    const planning = planSelected && override === undefined;
    if (planning && isOmnigentHostOptionId(runtimeHost)) {
      announce("Choose a local or SSH host to send a read-only plan request.", "assertive");
      return;
    }
    if (!planning && attachments.length === 0 && intentFromSlash(text)) return;
    if (attachmentsReading) return;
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
    // Only mentions whose `@path` token survived editing ride along — a
    // deleted reference must not silently re-enter the prompt.
    const outgoingMentions = mentionedFiles
      .filter((p) => text.includes(`@${p}`))
      .slice(0, MAX_FILE_MENTIONS);
    // CHAT-D11-04: Add to input history (the raw draft, without the quote
    // prefix — ↑ recall should restore what the user typed, not the blockquote).
    pushHistory(text);
    // Reply to Chat: fold the quoted target into the outgoing prompt so the
    // model sees it and it persists in the transcript; pass-through when unset.
    const quotedText = buildQuotedPrompt(replyTarget, text);
    const outgoingText = planning ? planningPrompt(quotedText) : quotedText;
    // Branching: consume a pending branch parent set by editTurnInComposer.
    // Read-and-clear atomically so it only applies to THIS send or queue item.
    const branchParent = pendingBranchParent;
    setPendingBranchParent(undefined);
    // A queued follow-up must remain on the branch that was visible while it
    // was composed. Branch navigation stays available during a live turn, so
    // resolving activeLeafId later could otherwise attach it to a sibling.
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
      // Queue-time metadata must not be re-read after a host, access, model,
      // or project selection changes while the current turn is streaming.
      projectRoot: requestProjectRoot,
      ...(outgoingMentions.length ? { mentionedFilesRoot: mentionRoot } : {}),
      modelOverride:
        modelState?.source === "session" &&
        modelState.effectiveModel &&
        modelState.effectiveModel !== "unknown"
          ? modelState.effectiveModel
          : modelState?.source === "runtime-default"
            ? ""
            : modelState?.source === "familiar-default" &&
                modelState.applicationState === "pending" &&
                modelState.effectiveModel &&
                modelState.effectiveModel !== "unknown"
              ? modelState.effectiveModel
              : null,
      ...(modelState?.source === "runtime-default"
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
    // Clear the persisted draft synchronously. The debounced writer (250ms) is
    // cancelled if ChatView unmounts right after a send (navigating to another
    // surface), which would leave the pre-send text in storage to reappear as an
    // unsent draft on return.
    clearDraft();
    clearAttachments();
    setMentionedFiles([]);
    // The enhance strip belongs to the draft just sent — reset it so it
    // doesn't linger over the now-empty composer and let Revert repopulate
    // the composer with the message the user already sent.
    promptEnhance.reset();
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
      planning ? { thinkingEffort, responseSpeed, modelControls, permissionMode: "read" } : undefined);
  };

  // Latest-ref for the memoized transcript's per-row actions (cave-likl).
  // Reassigned every render so TranscriptRows — which deliberately does NOT
  // re-render on composer keystrokes — always invokes closures that read the
  // CURRENT busy/turns/attachments state at call time. See TranscriptHandlers.
  // Approve/deny for a `needs-approval` mission (cave-l9hsu): both send an
  // inline answer through the ordinary send machinery — the same path a typed
  // reply takes — so the familiar resumes in place. Approve is the go-ahead;
  // deny keeps the mission armed and lets the familiar respond to the no.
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
    // Send only these answers, without consuming the draft, attachments,
    // quote target, slash commands, or pending composer edit branch.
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
  const transcriptHandlersRef = useRef<TranscriptHandlers>(null as unknown as TranscriptHandlers);
  transcriptHandlersRef.current = {
    siblingsFor,
    switchBranch,
    editTurnInComposer,
    regenerateFor,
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSendInitialPrompt, initialPrompt, initialPromptHandoffId, projectLaunchReady, sessionId, firstUse.payload?.state.step]);

  // "Start a task" tail end: the first send's "session" event hands over the
  // session id, and the card follows the chat. Fire-and-forget — a failed card
  // create must never disturb the running stream.
  const createLinkedTaskCard = async (forSessionId: string, promptText: string) => {
    const firstLine = promptText.split("\n")[0]?.trim() ?? "";
    const title = (firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine) || "New task";
    try {
      const res = await fetch("/api/board", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title,
          familiarId: familiar.id,
          projectId: resolvedProjectId !== NO_PROJECT_ID ? resolvedProjectId : null,
          cwd: activeProjectRoot || null,
          sessionId: forSessionId,
          status: "running",
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok || !json.card) throw new Error(json.error ?? "failed to create task card");
      publishBoardChanged();
      const card = json.card as Card;
      const task = {
        id: card.id,
        title: card.title,
        status: card.status,
        priority: card.priority,
        lifecycle: card.lifecycle,
        labels: card.labels,
        cwd: card.cwd,
        projectId: card.projectId ?? null,
        notes: card.notes?.trim() || null,
      };
      // Optimistic: the Task chip appears now; the conversation reload keeps it.
      setLinkedContext((prev) =>
        prev?.task ? prev : { task, tasks: [task, ...(prev?.tasks ?? [])], github: prev?.github ?? [] },
      );
      announce("Task card created and linked to this chat.");
    } catch {
      announce("Could not create the task card — the chat continues unlinked.", "assertive");
    }
  };

  /**
   * Apply streamed assistant text to the live turn in ONE state update.
   * Extracted from handleEvent's assistant_chunk case (cave-w50e) so the
   * stream loop's coalescer can flush a whole buffered window — dozens of
   * tokens — as a single turns map + registry advance instead of one per
   * SSE frame. The canonical response buffer's append operation is
   * chunking-invariant, so buffering never changes the final text.
   */
  const applyAssistantChunk = (
    text: string,
    assistantId: string,
    liveGeneration: LiveStreamGeneration,
  ) => {
    const canonicalText = liveGeneration.responseText.append(text);
    setAssistantLifecycle(
      assistantId,
      "streaming",
      liveGeneration.sessionId,
      liveStreamMetadata(liveGeneration),
    );
    updateLiveTurns((prev) =>
      prev.map((t) =>
        t.id === assistantId
          ? {
              ...t,
              text: canonicalText,
              pending: true,
              lifecycle: "streaming",
              // CHAT-D12-01: settle the synthetic row the moment text is
              // flowing — the streamed text IS the live signal from here
              // on. Leaving it "running" kept the activity timeline
              // pulsing for the entire stream. Same evidence settles the
              // server's "Starting <harness>" step, which the server itself
              // only closes at process exit.
              progress: upsertProgressEvent(settleProgressEventById(t.progress, "harness-start"), {
                id: "stream",
                label: "Receiving response",
                status: "done",
              }),
            }
          : t,
      ),
      assistantId,
      undefined,
      liveGeneration.sessionId,
      liveStreamMetadata(liveGeneration),
    );
  };

  const replaceAssistantText = (
    text: string,
    correction: ToolOffsetCorrection | undefined,
    assistantId: string,
    liveGeneration: LiveStreamGeneration,
  ) => {
    const canonicalText = liveGeneration.responseText.replace(text);
    setAssistantLifecycle(
      assistantId,
      "streaming",
      liveGeneration.sessionId,
      liveStreamMetadata(liveGeneration),
    );
    updateLiveTurns((prev) =>
      prev.map((t) =>
        t.id === assistantId
          ? {
              ...t,
              text: canonicalText,
              tools: rebaseToolTextOffsets(t.tools, correction),
              reasoningBlocks: rebaseToolTextOffsets(t.reasoningBlocks, correction),
              pending: true,
              lifecycle: "streaming",
            }
          : t,
      ),
      assistantId,
      undefined,
      liveGeneration.sessionId,
      liveStreamMetadata(liveGeneration),
    );
  };

  const handleEvent = (
    ev: StreamEvent,
    assistantId: string,
    request: FailedSend,
    liveGeneration: LiveStreamGeneration,
  ) => {
    switch (ev.kind) {
      case "session": {
        // A generation that started with no session id at all is a brand-new
        // chat: this event mints ev.sessionId for the first time, so no
        // canonical row can contain stale attention to clear. Resumed sessions
        // already carry their id at generation start and clear conservatively.
        const isBrandNewSession = liveGeneration.sessionId == null;
        if (!isBrandNewSession) {
          emitAttentionClear(ev.sessionId, liveGeneration.runId, liveGeneration.clearWatermark);
          liveGeneration.markAttentionCleared(ev.sessionId);
        }
        reconcileLiveChatGenerationSession(
          liveGeneration,
          ev.sessionId,
          liveGeneration.runId,
        );
        // Bind creation-refresh OUTSIDE the ownership guard. The provenance
        // gate is now encoded in the helper: only a sessionless generation
        // (originSessionId === null) may bind an unbound pending creation state;
        // an existing-session generation is rejected internally.
        creationRefreshStateRef.current = onCreationSessionIdentified(
          creationRefreshStateRef.current, liveGeneration.runId, liveGeneration.originSessionId, ev.sessionId,
        );
        if (ev.sessionId !== currentSessionRef.current) {
          // Only adopt the new session id into THIS view's refs when this run
          // still owns the displayed thread. The run slot blocks both overlapping
          // sessionless sends and resumed replacements arriving after switch/unmount.
          const owned = ownsDisplayedView({
            currentSessionId: currentSessionRef.current,
            originSessionId: liveGeneration.originSessionId,
            runId: liveGeneration.runId,
            displayedCreationRunId: displayedCreationRunIdRef.current,
          });
          const shouldPromote = canPromoteDisplayedSession({
            currentSessionId: currentSessionRef.current,
            originSessionId: liveGeneration.originSessionId,
            runId: liveGeneration.runId,
            displayedCreationRunId: displayedCreationRunIdRef.current,
          });
          if (owned) {
            liveSessionIdRef.current = ev.sessionId;
            currentSessionRef.current = ev.sessionId;
            if (liveGeneration.originSessionId == null) adoptDraftAccess(ev.sessionId);
            // This id was minted BY this view's own generation, which is the
            // only transition a sessionless /auto mission may be carried onto.
            // See reconcileAutoMissionOnSessionChange.
            autoMissionMintedSessionRef.current = ev.sessionId;
            setHistoryState("loaded");
            // Clear display ownership after adoption so no late event may
            // re-adopt via the done stable-ID fallback.
            displayedCreationRunIdRef.current = null;
          }
          // Router promotion: pass originSessionId so ChatRouter can match the
          // specific thread this generation started from (null for sessionless
          // new-chat; non-null for replacement/fork on an existing session).
          if (shouldPromote) {
            promoteDraft(ev.sessionId);
            onSessionStarted?.({
              newSessionId: ev.sessionId,
              expectedSessionId: liveGeneration.originSessionId,
              composeInstance,
            });
          }
        }
        if (taskArmedRef.current) {
          // One-shot: clear before the async create so a second session event
          // (or a retried send) can't double-create the card.
          taskArmedRef.current = false;
          setTaskArmed(false);
          void createLinkedTaskCard(ev.sessionId, request.text);
        }
        persistLiveTurns(
          turnsRef.current,
          assistantId,
          liveGeneration.controller,
          liveGeneration.sessionId,
          {
            runId: liveGeneration.runId,
            streamHealth: liveGeneration.streamHealth(),
          },
        );
        return;
      }
      case "response_metadata": {
        updateLiveTurns((prev) => prev.map((turn) => turn.id === assistantId
          ? { ...turn, responseMetadata: ev.responseMetadata }
          : turn), assistantId, undefined, liveGeneration.sessionId, liveStreamMetadata(liveGeneration));
        return;
      }
      case "assistant_chunk": {
        // Direct (non-coalesced) path — the stream loop routes chunks through
        // chunkCoalescer and never reaches this case; it stays for any other
        // handleEvent caller so a chunk is never silently dropped.
        applyAssistantChunk(ev.text, assistantId, liveGeneration);
        return;
      }
      case "assistant_replace": {
        replaceAssistantText(ev.text, ev.toolOffsetCorrection, assistantId, liveGeneration);
        return;
      }
      case "attachment": {
        // Agent-produced inline attachment: append to the live assistant turn
        // so a file chip renders immediately (persisted copy arrives on reload).
        updateLiveTurns((prev) =>
          prev.map((t) =>
            t.id === assistantId
              ? { ...t, attachments: [...(t.attachments ?? []), ev.attachment] }
              : t,
          ),
          assistantId,
          undefined,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        return;
      }
      case "progress": {
        upsertTurnProgress(
          assistantId,
          ev,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        return;
      }
      case "reasoning": {
        const block = normalizeReasoningBlock(ev.block);
        if (block) updateLiveTurns(
          (turns) => turns.map((turn) => turn.id === assistantId
            ? { ...turn, reasoningBlocks: mergeReasoningBlock(turn.reasoningBlocks, block) } : turn),
          assistantId,
          liveGeneration.controller,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        return;
      }
      case "tool_use": {
        setAssistantLifecycle(
          assistantId,
          "tooling",
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        const incoming: ToolEvent = {
          id: ev.id ?? crypto.randomUUID(),
          name: ev.name,
          input: ev.input,
          output: ev.output,
          status: normalizeToolStatus(ev.status ?? "running"),
          durationMs: ev.durationMs,
        };
        incoming.activity = normalizeToolActivity(ev.activity, incoming.id, incoming.status);
        updateLiveTurns((prev) =>
          prev.map((t) => {
            if (t.id !== assistantId) return t;
            const tools = t.tools ?? [];
            const existingIdx = tools.findIndex((x) => x.id === incoming.id);
            const nextTools =
              existingIdx >= 0
                ? tools.map((x, i) =>
                    i === existingIdx
                      ? {
                          ...mergeToolObservation(x, incoming),
                          // Preserve the first chronological position.
                          textOffset: x.textOffset,
                        }
                      : x,
                  )
                : // CHAT-D4-01: first event for this call — record how much
                  // text had streamed so far, so the tool block renders at
                  // its chronological position between prose spans.
                  [...tools, { ...incoming, textOffset: t.text.length }];
            // Post-tool events carry no input, so summarize from the merged
            // record (which preserves the input captured at pre-tool time).
            const mergedTool = nextTools[existingIdx >= 0 ? existingIdx : nextTools.length - 1]!;
            const argSummary = toolArgSummary(
              incoming.name,
              existingIdx >= 0 ? nextTools[existingIdx]?.input : incoming.input,
            );
            return {
              ...t,
              tools: nextTools,
              lifecycle: t.pending ? "tooling" : t.lifecycle,
              // A tool event is proof the harness started — settle the
              // server's "Starting <harness>" step (tooling turns can run
              // long before any prose streams; see settleProgressEventById).
              progress: upsertProgressEvent(settleProgressEventById(t.progress, "harness-start"), {
                id: "tools",
                label: toolStatusLabel(mergedTool.status),
                detail: argSummary ? `${incoming.name}(${argSummary})` : incoming.name,
                status: toolProgressStatus(mergedTool.status),
                durationMs: mergedTool.durationMs,
              }),
            };
          }),
          assistantId,
          undefined,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        return;
      }
      case "done": {
        updateLiveTurns((prev) =>
          prev.map((t) =>
            t.id === assistantId
              ? {
                  ...t,
                  pending: false,
                  tools: settleToolObservations(t.tools),
                  error: ev.isError ?? false,
                  lifecycle: ev.isError ? "failed" : "complete",
                  durationMs: ev.durationMs,
                  usage: ev.usage,
                  costUsd: ev.costUsd,
                  responseMetadata: ev.responseMetadata,
                  persistedTurnId: ev.persistedTurnId ?? t.persistedTurnId,
                  progress: settleRunningProgress(t.progress, ev.isError ? "error" : "done"),
                }
              : t,
          ),
          assistantId,
          undefined,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        if (ev.isError) {
          setLastFailedSend(request);
          // A turn that finishes with isError used to leave no banner — only an
          // inline failed marker. Surface it in the debug strip too, pulling the
          // message from the turn's errored step when the stream gave none.
          setError((prev) => prev ?? "The agent run ended with an error.");
          raiseDebugError({ turnId: assistantId });
        } else {
          liveGeneration.markPersistenceConfirmed();
          // cave-fy1q phase 3: first completed reply ever — no-op unless the
          // first-open anchor exists (fresh installs only).
          stampFirstReplyOnce();
          window.dispatchEvent(new Event(CHAT_REPLY_COMPLETED_EVENT));
        }
        void refreshUsagePlan(ev.responseMetadata?.confirmedModel ?? ev.responseMetadata?.model ?? null);
        if (ev.sessionId) {
          reconcileLiveChatGenerationSession(
            liveGeneration,
            ev.sessionId,
            liveGeneration.runId,
          );
        }
        if (ev.sessionId && ev.sessionId !== currentSessionRef.current) {
          // Same run-and-thread ownership predicate as the "session" event.
          const owned = ownsDisplayedView({
            currentSessionId: currentSessionRef.current,
            originSessionId: liveGeneration.originSessionId,
            runId: liveGeneration.runId,
            displayedCreationRunId: displayedCreationRunIdRef.current,
          });
          const shouldPromote = canPromoteDisplayedSession({
            currentSessionId: currentSessionRef.current,
            originSessionId: liveGeneration.originSessionId,
            runId: liveGeneration.runId,
            displayedCreationRunId: displayedCreationRunIdRef.current,
          });
          if (owned) {
            liveSessionIdRef.current = ev.sessionId;
            currentSessionRef.current = ev.sessionId;
            if (liveGeneration.originSessionId == null) adoptDraftAccess(ev.sessionId);
            // This id was minted BY this view's own generation, which is the
            // only transition a sessionless /auto mission may be carried onto.
            // See reconcileAutoMissionOnSessionChange.
            autoMissionMintedSessionRef.current = ev.sessionId;
            setHistoryState("loaded");
            // Clear display ownership after adoption (same as session event path).
            displayedCreationRunIdRef.current = null;
          }
          // Router promotion: pass originSessionId so ChatRouter can match the
          // specific thread this generation started from (mirrors the session event path).
          if (shouldPromote) {
            promoteDraft(ev.sessionId);
            onSessionStarted?.({
              newSessionId: ev.sessionId,
              expectedSessionId: liveGeneration.originSessionId,
              composeInstance,
            });
          }
        }
        const completedSessionId = ev.sessionId ?? liveGeneration.sessionId;
        // Bind creation-refresh to this generation's session ID before the done
        // decision. Covers: (a) the race where done arrives before the "session"
        // event (no prior binding), and (b) background generations where the user
        // switched away — session event already bound the state, this is idempotent.
        // The provenance gate is encoded in the helper: only a sessionless
        // generation (originSessionId === null) may bind; a retry participates
        // only when its origin matches the already-bound creation session; an
        // unrelated existing-session generation is rejected internally.
        if (completedSessionId) {
          creationRefreshStateRef.current = onCreationSessionIdentified(
            creationRefreshStateRef.current, liveGeneration.runId, liveGeneration.originSessionId, completedSessionId,
          );
        }
        const { shouldRefresh: shouldCreationRefresh, nextState: nextCreationRefreshState } =
          onDoneCreationRefresh(creationRefreshStateRef.current, liveGeneration.runId, completedSessionId, ev.isError);
        creationRefreshStateRef.current = nextCreationRefreshState;
        // Replacement refresh: a resumed session (non-null origin) whose server-
        // assigned stable ID differs from the origin (replacement/fork, e.g.
        // OpenCode resume) needs a sidebar refresh so the new row appears.
        // Background replacements refresh the sidebar but must not adopt the
        // display — ownership is guarded upstream in the "session" and "done" event
        // handlers via ownsDisplayedView.
        const shouldReplacementRefresh = shouldReplacementRefreshOnDone(
          liveGeneration.originSessionId,
          completedSessionId,
          ev.isError,
        );
        // Consolidate creation, replacement, and board refresh sources to a single
        // call so no double-invocation is possible regardless of which path fires.
        // A Board native-chat handoff already owns the stable conversation id, so
        // its "session" event does not promote the router; refreshing here after
        // persistence restores the normal work/rail view from the one-shot bridge mode.
        const shouldRefreshSessions = shouldCreationRefresh || shouldReplacementRefresh || (startNewConversation && !!ev.sessionId && !ev.isError);
        // Use the latest callback while mounted; stale runs may not refresh a
        // replacement compose after layout cleanup revokes display ownership.
        if (shouldRefreshSessions) onSessionsChangedRef.current?.();
        persistLiveTurns(
          turnsRef.current,
          assistantId,
          liveGeneration.controller,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        return;
      }
      case "error": {
        setError(ev.message);
        setLastFailedSend(request);
        if (isAccessRefusalCode(ev.code)) {
          setAccessRefusal({ code: ev.code, requested: request.controls?.permissionMode ?? effectivePermissionMode });
        }
        markAssistantError(
          assistantId,
          liveGeneration.sessionId,
          liveStreamMetadata(liveGeneration),
        );
        raiseDebugError({ turnId: assistantId, code: ev.code, harness: ev.harness, model: ev.model });
        if (ev.code === "ENOENT") onOpenOnboarding?.();
        return;
      }
    }
  };

  const markAssistantError = (
    id: string,
    targetSessionId: string | null = currentSessionRef.current,
    metadata?: LiveChatGenerationMetadata,
  ) => {
    updateLiveTurns((prev) =>
      prev.map((t) => (
        t.id === id
          ? { ...t, pending: false, tools: settleToolObservations(t.tools), error: true, lifecycle: "failed", progress: settleRunningProgress(t.progress, "error") }
          : t
      )),
      id,
      undefined,
      targetSessionId,
      metadata,
    );
  };

  function setAssistantLifecycle(
    id: string,
    lifecycle: ChatTurnLifecycle,
    targetSessionId: string | null = currentSessionRef.current,
    metadata?: LiveChatGenerationMetadata,
  ) {
    updateLiveTurns((prev) =>
      prev.map((t) => (t.id === id ? { ...t, lifecycle } : t)),
      id,
      undefined,
      targetSessionId,
      metadata,
    );
  }

  function upsertTurnProgress(
    id: string,
    event: {
      id?: string;
      label: string;
      detail?: string;
      status?: "running" | "done" | "notice" | "error";
      durationMs?: number;
    },
    targetSessionId: string | null = currentSessionRef.current,
    metadata?: LiveChatGenerationMetadata,
  ) {
    updateLiveTurns((prev) =>
      prev.map((t) => (t.id === id ? { ...t, progress: upsertProgressEvent(t.progress, event) } : t)),
      id,
      undefined,
      targetSessionId,
      metadata,
    );
  }

  const onComposerKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // One undo after a coven:ui pre-fill restores the draft it replaced.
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
    // ⌘⇧A opens the attach picker — the "+" menu's Attach-file shortcut.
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
      // Esc precedence: an open mention menu consumes Esc (dismiss) before
      // the slash-menu and busy-cancel branches below (#402 ordering). The
      // two menus never open together — `@` is mid-token, `/` first-token.
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionDismissed(true);
        return;
      }
    }
    // The inline slash menus (Esc-dismiss, ↑↓/Tab/Enter across all four
    // pickers) — shared hook. Ordering is load-bearing: the @-mention branch
    // above consumes Esc first (#402), and the busy-cancel branch below only
    // sees Esc once no menu is open, so a dismissed menu never costs a
    // live stream.
    if (handleMenuKey(e)) return;
    // Tab cycles {{placeholder}} tokens left in the draft (Shift+Tab
    // reverses; Tab on a selected {{name|default}} accepts the default).
    // After the menus — they own Tab-complete while open — and only when a
    // token exists, so native focus-move survives (a11y).
    if (handlePlaceholderTab(e, inputRef.current, setInput)) return;
    // CHAT-D11-04: Input history navigation (↑↓), matching HomeComposer
    if (handleArrowKey(e, input, setInput)) return;
    // Recommended-next-path ghost fill: an EMPTY composer showing the
    // recommendation as its placeholder accepts it with ⇥. Ordered after the
    // menus and token branches — they keep owning Tab while open — and gated
    // on the empty draft so native Tab focus-move survives the moment there's
    // real text (a11y). Fill, never send: the draft stays editable.
    //
    // ← is deliberately NOT an accept key (cave-i66c). It was added on the
    // reasoning that an empty textarea makes it inert, but "inert" is only true
    // of the text buffer: ArrowLeft stays a live navigation key for screen
    // readers and IME candidate lists, and preventDefault here eats it for
    // them. It is also the one key a person presses expecting nothing to
    // happen, so spending it to paste an assistant suggestion into their draft
    // is a surprise with no undo affordance. Tab is the only accept.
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
    // `isComposing` is true for the Enter that confirms an IME candidate
    // (CJK/pinyin/kana). Treating that Enter as "send" fires a half-composed,
    // garbled message and destroys the candidate selection, so let the IME keep it.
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
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const setChatArchived = useCallback(async (archived: boolean) => {
    if (!sessionId || archiving) return;
    setArchiving(true);
    setError(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ archived }),
      });
      const json = await res.json().catch(() => ({ ok: false }));
      if (!res.ok || !json.ok) {
        setError(json.error ?? (archived ? "archive failed" : "unarchive failed"));
        return;
      }
      announce(archived ? "Chat archived — it won't appear in the rail." : "Chat restored to the rail.");
      onSessionsChanged?.();
      // Leaving mirrors delete only for archive; unarchive keeps you in place.
      if (archived) {
        onSessionRemoved?.(sessionId, "archived");
        onBack?.(sessionId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : archived ? "archive failed" : "unarchive failed");
    } finally {
      setArchiving(false);
    }
  }, [announce, archiving, onBack, onSessionRemoved, onSessionsChanged, sessionId]);

  const deleteChat = async () => {
    if (!sessionId || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/chat/conversation/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({ ok: false }));
      if (!res.ok || !json.ok) {
        setError(json.error ?? "delete failed");
        return;
      }
      onSessionsDeleted([sessionId]);
      onSessionRemoved?.(sessionId, "deleted");
      onBack?.(sessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "delete failed");
    } finally {
      setDeleting(false);
    }
  };

  // Archive is delete's reversible sibling: the chat leaves every rail (rails
  // are archive-free by default — chat-siderail-hide-archived) but the
  // transcript survives, reachable via the chat list's "Show archived" toggle
  // where the same menu item unarchives it back onto the rail.
  // Rail drag-to-promote retains this callback for turning a solo chat into a coven.
  const promotableFamiliars = useMemo(
    () => addableFamiliars(familiars, familiar.id),
    [familiar.id, familiars],
  );
  const promotableFamiliarIds = useMemo(
    () => promotableFamiliars.map((candidate) => candidate.id),
    [promotableFamiliars],
  );

  const promoteToCoven = useCallback(
    (addedId: string) => {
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
    },
    [announce, familiar.display_name, familiar.id, familiars, resolvedProjectId, sessionId],
  );

  // Drag a familiar from the rail's switcher into this thread (cave-76yfq).
  // The zone arms only for a familiar this thread can actually accept, so
  // dragging the host over their own transcript shows nothing rather than a
  // target that would reject the drop.
  const [familiarDrag, setFamiliarDrag] = useState<FamiliarDragDetail | null>(null);
  const [dropHover, setDropHover] = useState(false);

  useEffect(() => {
    const onStart = (e: Event) => {
      const detail = (e as CustomEvent<FamiliarDragDetail>).detail;
      if (!detail?.id) return;
      if (!canDropFamiliar({ draggedId: detail.id, hostId: familiar.id, addableIds: promotableFamiliarIds })) return;
      setFamiliarDrag(detail);
    };
    const onEnd = () => {
      setFamiliarDrag(null);
      setDropHover(false);
    };
    window.addEventListener(FAMILIAR_DRAG_START, onStart);
    window.addEventListener(FAMILIAR_DRAG_END, onEnd);
    return () => {
      window.removeEventListener(FAMILIAR_DRAG_START, onStart);
      window.removeEventListener(FAMILIAR_DRAG_END, onEnd);
    };
  }, [familiar.id, promotableFamiliarIds]);

  const handleFamiliarDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const dropped = readFamiliarDrag(e.dataTransfer) ?? familiarDrag?.id ?? null;
      setFamiliarDrag(null);
      setDropHover(false);
      if (!dropped) return;
      if (!canDropFamiliar({ draggedId: dropped, hostId: familiar.id, addableIds: promotableFamiliarIds })) return;
      promoteToCoven(dropped);
    },
    [familiar.id, familiarDrag, promoteToCoven, promotableFamiliarIds],
  );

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
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // The linked-context strip (task/GitHub chips + link/create affordances)
  // rides the composer footer band — beside the project, runtime, and git
  // context — so the chat's metadata reads where the message is written; the
  // composer menu's linked-work group offers the same flows as menu rows.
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

  // The pending response must not inherit the preceding turn's identity while
  // waiting for its own native report. Header and context meter share it.
  const displayResponseMetadata = activePendingTurn
    ? activePendingTurn.responseMetadata : lastSettledAssistantTurn?.responseMetadata;
  const contextRowModel = responseMetadataModel(displayResponseMetadata);

  // ── Composer placement (Chat.dc.html 2b) ────────────────────────────────
  // One composer, two positions. On a brand-new chat the design puts the brief
  // directly under the hero — its mock has no dock at all — so the SAME element
  // renders inline there and docked everywhere else. Extracted to a variable
  // rather than duplicated: a second composer would mean two textareas sharing
  // nothing, with draft, project, model, branch and enhance state forked.
  // Context controls follow the same pattern: constructed once as
  // chatContextControls and rendered in exactly ONE place — the composer's
  // footer cluster, for new and active chats alike (cave-zfmqm). They were
  // placed adaptively before, which is how the session header ended up
  // carrying a picker toolbar.
  // Tool-only commands such as /image and /auto can produce transcript turns
  // before the daemon assigns a session id. The new-chat dashboard disappears
  // as soon as that happens, so move the same composer into the reply dock.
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
  const composerPopoverPlacement = inlineComposer ? "bottom-start" : undefined;
  const composerAutocompletePosition = inlineComposer ? "top-full mt-2" : "bottom-full mb-2";
  const hasStagedComposerInput =
    input.length > 0 ||
    attachments.length > 0 ||
    attachmentsReading ||
    Boolean(attachmentNotice) ||
    replyTarget !== null ||
    taskArmed ||
    dictation.listening ||
    dropActive;
  const showDockedComposer = shouldShowDockedComposer({ readOnly: flowBackedSession });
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
      promotableModel={promotableModel}
      onPromoteModelToDefault={handlePromoteModelToDefault}
      modelCapabilities={modelCapabilities}
      modelControls={modelControls}
      onModelControlChange={handleModelControlChange}
      modelDisabled={busy}
      projectRoot={activeProjectRoot}
      onOpenUrl={onOpenUrl}
      registerCurrentRoot={setupCandidateRoot ?? undefined}
      onRegisterCurrentRoot={
        setupCandidateRoot ? () => setProjectSetupRoot(setupCandidateRoot) : undefined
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
      onChange={next => {
        taskArmedRef.current = next === "board";
        setTaskArmed(next === "board");
        setPlanSelected(next === "plan");
      }}
    />
  );

  // One Tools menu, placed by width (#5954): desktop puts it in the action
  // cluster beside Send, where the context meter sat; narrower layouts keep
  // the floating tab and the phone's rest-state geometry unchanged.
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
          setInput(ins.text);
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
        onHostPick: setRuntimeHost,
        sections: composerResponseSections,
        onSaveAsTemplate: () => setSaveTemplateSeed(input),
        saveAsTemplateDisabled: !input.trim(),
        indicator:
          composerHostValue !== LOCAL_HOST_ID ||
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
          onSelect: toggleMobileAutoMode,
        },
        retry: { disabled: !lastFailedSend || busy, onSelect: retryLastSend },
        summarize: { disabled: busy, onSelect: summarizeSession },
        call: { disabled: !sessionId, onSelect: () => void openVoiceCall() },
        guidance: { label: guidanceLabel, onSelect: firstUse.openGuide },
      } : undefined}
    />
  );

  // A settled Claude plan in Explore is the cue for "Build this plan" (#6445).
  // Other runtimes can show the same tool names, and the continuation is
  // Claude's, so only a Claude chat gets the cue.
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
    <footer
      className="cave-composer-dock"
    >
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
          <Button variant="ghost" onClick={retryHistory}>
            Try live connection
          </Button>
        </div>
      ) : historyDenied ? null : (
        <>
          {!offlineReadOnly ? (
            <ChatAccessBar
              mode={effectivePermissionMode}
              familiarName={familiar.display_name}
              projectName={accessProject?.name ?? null}
              projectAccess={accessProject?.access ?? null}
              buildAccess={buildAccess}
              planReady={latestPlanReady}
              busy={busy || accessActionBusy}
              accessBusy={accessActionBusy}
              grantUndo={grantUndo}
              onSwitchToBuild={switchChatToBuild}
              onBuildPlan={buildThisPlan}
              onGrantWrite={accessProject ? () => void grantChatProjectWrite(false) : undefined}
              onUndoGrant={() => void undoChatGrant()}
              onDismissUndo={() => {
                setGrantUndo(null);
                priorChatAccessRef.current = null;
              }}
            />
          ) : null}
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
              <Button variant="ghost" onClick={() => setProjectSetupRoot(setupCandidateRoot)}>
                Set up as project…
              </Button>
              <button
                type="button"
                className="focus-ring grid h-5 w-5 shrink-0 place-items-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                aria-label="Dismiss project setup suggestion"
                onClick={dismissSetupBanner}
              >
                <Icon name="ph:x" width={11} aria-hidden />
              </button>
            </div>
          ) : null}
          <div className="cave-composer-shell">
            {mentionOpen ? (
              <div className={`cave-composer-popover absolute left-0 right-0 ${composerAutocompletePosition} overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] shadow-2xl`}>
                <ul className="max-h-72 overflow-y-auto p-1.5" id={mentionListboxId} role="listbox" aria-label="Workspace files">
                  {mentionMatches.map((file, i) => {
                    const active = i === mentionActiveIdx;
                    const base = file.split("/").pop() ?? file;
                    return (
                      <li
                        key={file}
                        role="option"
                        id={`${mentionListboxId}-opt-${i}`}
                        aria-selected={active}
                      >
                        <button
                          type="button"
                          tabIndex={-1}
                          ref={active ? activeMentionOptionRef : null}
                          onMouseEnter={() => setMentionIdx(i)}
                          onClick={() => selectMention(file)}
                          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[length:var(--text-base)] transition-colors ${
                            active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]/60"
                          }`}
                        >
                          <Icon name="ph:file-code" width={15} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
                          <span className="font-mono font-medium text-[var(--text-primary)]">{base}</span>
                          <span className="flex-1 truncate text-[length:var(--text-sm)] text-[var(--text-muted)]">{file}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <div className="border-t border-[var(--border-hairline)] px-3 py-1.5 text-[length:var(--text-2xs)] text-[var(--text-muted)]">
                  {keys.up}{keys.down} navigate · {keys.enter} insert · Tab insert · esc cancel
                </div>
              </div>
            ) : null}
            {modelMenuActive && modelOptions ? (
              <div className={`cave-composer-popover absolute left-0 right-0 ${composerAutocompletePosition} overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] shadow-2xl`}>
                <ul className="max-h-72 overflow-y-auto p-1.5" id={slashListboxId} role="listbox" aria-label="Models">
                  {modelOptions.map((m, i) => {
                    const active = i === slashIdx;
                    return (
                      <li key={m.id} role="option" id={`${slashListboxId}-opt-${i}`} aria-selected={active}>
                        <button
                          type="button"
                          tabIndex={-1}
                          ref={active ? activeSlashOptionRef : null}
                          onMouseEnter={() => setSlashIdx(i)}
                          onClick={() => {
                            handleSelectModel(m.id);
                            appendSystem(`Model set to ${m.id}.`);
                            setInput("");
                            inputRef.current?.focus();
                          }}
                          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[length:var(--text-base)] transition-colors ${
                            active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]/60"
                          }`}
                        >
                          <span className="font-medium text-[var(--text-primary)]">{m.label}</span>
                          <span className="flex-1 truncate font-mono text-[length:var(--text-2xs)] text-[var(--text-muted)]">{m.id}</span>
                        </button>
                      </li>
                    );
                  })}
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
                  {skillOptions.map((s, i) => {
                    const active = i === slashIdx;
                    return (
                      <li key={s.id} role="option" id={`${slashListboxId}-opt-${i}`} aria-selected={active}>
                        <button
                          type="button"
                          tabIndex={-1}
                          ref={active ? activeSlashOptionRef : null}
                          onMouseEnter={() => setSlashIdx(i)}
                          onClick={() => invokeSkillOption(s)}
                          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[length:var(--text-base)] transition-colors ${
                            active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]/60"
                          }`}
                        >
                          <Icon name="ph:sparkle" width={15} className="shrink-0 text-[var(--accent-presence)]" aria-hidden />
                          <span className="font-medium text-[var(--text-primary)]">{s.name}</span>
                          <span className="flex-1 truncate text-[length:var(--text-sm)] text-[var(--text-muted)]">
                            {s.description || s.id}
                          </span>
                          {s.argumentHint ? (
                            <span className="font-mono text-[length:var(--text-2xs)] text-[var(--text-muted)]">
                              {s.argumentHint}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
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
                  {promptOptions.map((p, i) => {
                    const active = i === slashIdx;
                    return (
                      <li key={p.id} role="option" id={`${slashListboxId}-opt-${i}`} aria-selected={active}>
                        <button
                          type="button"
                          tabIndex={-1}
                          ref={active ? activeSlashOptionRef : null}
                          onMouseEnter={() => setSlashIdx(i)}
                          onClick={() => insertPrompt(p)}
                          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[length:var(--text-base)] transition-colors ${
                            active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]/60"
                          }`}
                        >
                          <Icon name={promptIconName(p.icon)} width={15} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
                          <span className="font-medium text-[var(--text-primary)]">{p.name}</span>
                          <span className="flex-1 truncate text-[length:var(--text-sm)] text-[var(--text-muted)]">
                            {p.description || p.id}
                          </span>
                        </button>
                      </li>
                    );
                  })}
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
                  {slashSuggestions.map((cmd, i) => {
                    const active = i === slashIdx;
                    return (
                      <li
                        key={cmd.name}
                        role="option"
                        id={`${slashListboxId}-opt-${i}`}
                        aria-selected={active}
                      >
                        <button
                          type="button"
                          tabIndex={-1}
                          ref={active ? activeSlashOptionRef : null}
                          onMouseEnter={() => setSlashIdx(i)}
                          onClick={() => {
                            completeCommand(cmd.name, Boolean(cmd.argPlaceholder));
                            inputRef.current?.focus();
                          }}
                          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[length:var(--text-base)] transition-colors ${
                            active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]/60"
                          }`}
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
                        </button>
                      </li>
                    );
                  })}
                  {skillCommandRows.length > 0 ? (
                    <li role="presentation" className="px-3 pb-1 pt-2.5 text-[length:var(--text-sm)] font-medium text-[var(--text-muted)]">
                      Skills
                    </li>
                  ) : null}
                  {skillCommandRows.map((s, i) => {
                    const idx = slashSuggestions.length + i;
                    const active = idx === slashIdx;
                    return (
                      <li key={`skill-${s.id}`} role="option" id={`${slashListboxId}-opt-${idx}`} aria-selected={active}>
                        <button
                          type="button"
                          tabIndex={-1}
                          ref={active ? activeSlashOptionRef : null}
                          onMouseEnter={() => setSlashIdx(idx)}
                          onClick={() => invokeSkillOption(s)}
                          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[length:var(--text-base)] transition-colors ${
                            active ? "bg-[var(--bg-hover)]" : "hover:bg-[var(--bg-hover)]/60"
                          }`}
                        >
                          <Icon name="ph:sparkle" width={15} className="shrink-0 text-[var(--accent-presence)]" aria-hidden />
                          <span className="font-medium text-[var(--text-primary)]">{s.name}</span>
                          <span className="flex-1 truncate text-[length:var(--text-sm)] text-[var(--text-muted)]">
                            {s.description || s.id}
                          </span>
                          {s.argumentHint ? (
                            <span className="font-mono text-[length:var(--text-2xs)] text-[var(--text-muted)]">
                              {s.argumentHint}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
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
              onAuto={toggleMobileAutoMode}
              onRetry={retryLastSend}
              onStop={cancelSend}
              onSummarize={summarizeSession}
              onAttach={() => fileInputRef.current?.click()}
              onVoice={() => void openVoiceCall()}
            />

            <div
              className="cave-composer-panel"
              data-access-mode={planSelected ? "read" : effectivePermissionMode}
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
                {isMobile ? composerActionsMenu : null}
                {isMobile && composerModeTabs}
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
                notice={attachmentNotice}
                reading={attachmentsReading}
                onDismiss={() => {
                  dismissAttachmentNotice();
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
                          removeAttachment(attachment.id);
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
                    onClick={() => setReplyTarget(null)}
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
                    setInput(legacyDraft);
                    writeComposerDraft(composerDraftKey, "");
                    setLegacyDraft("");
                    announce("Previous draft restored to this chat.");
                    inputRef.current?.focus();
                  }}
                >
                  Restore previous draft
                </Button>
              ) : null}
              {canRestoreHomeDraft && !input && !legacyDraft ? (
                <Button variant="ghost" size="sm" onClick={restoreHomeDraft}>
                  Restore previous workspace draft
                </Button>
              ) : null}
              <div className="cave-composer-input-wrap" role="tabpanel" id={modePanelId} aria-labelledby={`${modeTabsId}-tab-${composerMode}`}>
              <ComposerMarkdownLayer
                value={input}
                textareaRef={inputRef}
                onDecoratedChange={setComposerDecorated}
              />
              <textarea
                ref={inputRef}
                onFocus={engageComposer}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  syncComposerCaret(e);
                }}
                onKeyDown={onComposerKey}
                onKeyUp={syncComposerCaret}
                onClick={syncComposerCaret}
                onSelect={syncComposerCaret}
                onPaste={handlePaste}
                placeholder={
                  busy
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
                  <DictationStrands />
                  {dictation.partial || "Listening…"}
                </div>
              ) : null}
              <div className="cave-composer-controls">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={CHAT_ATTACHMENT_ACCEPT}
                  multiple
                  hidden
                  onChange={(e) => {
                    // Snapshot the files and clear the input synchronously so picking the
                    // SAME file again still fires onChange (e.g. re-attach after the CSV
                    // or 10-attachment-cap early returns in addFiles).
                    const files = e.currentTarget.files ? Array.from(e.currentTarget.files) : null;
                    e.currentTarget.value = "";
                    void addFiles(files);
                  }}
                />
                <div className="cave-composer-control-row">
                  <div className="cave-composer-utility-row">
                    {isMobile ? (
                      <ComposerContextMeter usage={lastSettledAssistantTurn?.usage} model={contextRowModel ?? undefined} />
                    ) : composerActionsMenu}
                    {!isMobile && composerModeTabs}
                  </div>
                  <div className="cave-composer-submit-row">
                    {!isMobile && sessionId && !flowBackedSession && composerMode === "chat" ? <ChatSendLater key={sessionId} sessionId={sessionId}
                      captureMessage={() => {
                        if (historyState !== "loaded" || !projectLaunchReady || attachmentsReading) throw new Error("Load this chat and finish preparing attachments before scheduling.");
                        if (isOmnigentHostOptionId(runtimeHost)) throw new Error("Choose a chat host before scheduling a reply.");
                        if (!input.trim() && !attachments.length) return null;
                        if (input.trim().startsWith("/")) throw new Error("Send commands directly. Only replies can be scheduled.");
                        const parent = pendingBranchParent !== undefined ? pendingBranchParent : activeLeafId || null;
                        return {
                          familiarId: familiar.id, sessionId,
                          prompt: buildQuotedPrompt(replyTarget, input.trim()),
                          projectRoot: requestProjectRoot ?? undefined,
                          attachments: stripPreviewOnlyAttachmentFieldsKeepingImages(attachments.map(({ id: _id, ...attachment }) => attachment)),
                          modelControls: { ...modelControls }, permissionMode: effectivePermissionMode,
                          ...(runtimeHost ? { runtimeHost } : {}),
                          ...(modelState?.source === "runtime-default"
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
                        setInput(""); clearDraft(); clearAttachments(); setMentionedFiles([]);
                        setReplyTarget(null); setPendingBranchParent(undefined); promptEnhance.reset();
                      }} /> : null}

                    {busy && (input.trim() || attachments.length > 0) ? (
                      <ComposerSubmitButton
                        onClick={() => void send()}
                        disabled={attachmentsReading}
                        title="Queue message"
                        aria-label="Queue message"
                      />
                    ) : null}
                    {busy ? (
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
                    <VoicePill key={scopedDraftKey}
                      disabled={busy || voiceCallOpen || voiceCallPending || dictation.listening || offlineReadOnly || attachments.length >= MAX_CHAT_ATTACHMENTS}
                      onFile={(file: File) => { void addFiles([file]); }}
                      onError={(message: string) => { setError(message); announce(message, "assertive"); }}
                    />
                    <button
                      type="button"
                      className="cave-composer-footer-action focus-ring"
                      onClick={() => void openVoiceCall()}
                      disabled={!projectLaunchReady || voiceCallPending || (busy && !sessionId)}
                      title="Voice call"
                      aria-label="Voice call"
                    >
                      <Icon name="ph:phone" width="var(--icon-md)" aria-hidden />
                    </button>
                    {!busy ? (
                      <ComposerSubmitButton
                        onClick={() => void send()}
                        disabled={attachmentsReading || !projectLaunchReady || (!input.trim() && attachments.length === 0)}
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
                    {!isMobile ? (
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


  return (
    <UiBlockHostContext.Provider value={uiBlockHost}>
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
      {(!inlineComposer || busy) && (
        <header className="cave-chat-linear-header reveal-scope">
          <div className="cave-mobile-header-identity">
            <ChatPhoneThreadsToggle />
            {!taskTitle && <div className="cave-mobile-header-familiar">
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
            </div>}
            {!taskTitle && <span className={[
              "cave-mobile-daemon-pill",
              daemonRunning === false ? "cave-mobile-daemon-pill--offline" : "cave-mobile-daemon-pill--ready",
            ].join(" ")}>
              <span aria-hidden />
              {daemonRunning === false ? "offline" : "ready"}
            </span>}
            {!taskTitle && daemonRunning === false ? <MetaLineStartDaemon /> : null}
            <ChatPhoneCodeRailToggle />
            <MobileChatContextMenu
              familiar={familiar}
              session={session ?? null}
              daemonRunning={daemonRunning}
              linkedContext={linkedContext}
              historyState={historyState}
              projectRoot={projectRoot}
              onOpenDebug={sessionId ? () => setDebugModalOpen(true) : undefined}
            />
          </div>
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
                    turns={turns}
                    usage={lastSettledAssistantTurn?.usage}
                    costUsd={lastSettledAssistantTurn?.costUsd}
                    durationMs={lastSettledAssistantTurn?.durationMs}
                  />
                ) : null}
                <RunActivityStrip
                  activeTurn={activePendingTurn}
                  lastTurn={lastSettledAssistantTurn}
                  identityGaps={lastSettledAssistantTurn ? runtimeIdentityGaps(responseMetadataIdentity(displayResponseMetadata)) : []}
                />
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
                  onOpenVoice={() => void openVoiceCall()}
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
                  onClick={openFind}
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
                  onOpenDebug={openDebug}
                  onOpenGuidance={firstUse.openGuide}
                  guidanceLabel={guidanceLabel}
                  promotableFamiliars={promotableFamiliars}
                  onPromoteToCoven={promoteToCoven}
                  reflecting={reflecting}
                  onReflect={familiar.id && reflectTranscript ? () => void reflectOnThread() : undefined}
                  deleting={deleting}
                  onDelete={() => void deleteChat()}
                  registerCurrentRoot={setupCandidateRoot ?? undefined}
                  onRegisterCurrentRoot={
                    setupCandidateRoot ? () => setProjectSetupRoot(setupCandidateRoot) : undefined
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
      )}
      {overflowAddProject.addProjectModal}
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
      {/* Chat.dc.html 2a: find slides open as a band under the title row —
          controls over a scrollable list of every hit. The list is the point:
          a bare "3 / 17" makes you press Next until you recognise the one you
          wanted, while rows let you read them and jump straight there. */}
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
      {currentStarterConflict ? <aside className="first-use-nudge workspace-notice-surface" aria-label="Starter request needs review"><span>Your existing draft is kept. Use the incoming request instead?</span><Button variant="ghost" size="xs" onClick={() => { if (currentDraftKeyRef.current !== currentStarterConflict.key) return; setInput(currentStarterConflict.text); setStarterDraftConflict(null); }}>Use starter request</Button><Button variant="ghost" size="xs" onClick={() => setStarterDraftConflict(null)}>Keep my draft</Button></aside> : null}
      <ToolProjectRootContext.Provider value={session?.project_root ?? projectRoot ?? null}>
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
                body="Check your sign-in and project access, then retry."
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
            ) : sessionId === null && paneFocused !== undefined ? (
              <div className="chat-project-pane__compose">{composerNode}</div>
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
            allTurns={activePath}
            autoMission={autoMission}
            windowStart={transcriptWindowStart}
            foldOpen={foldOpen}
            onToggleFold={toggleFold}
            onPage={pageTranscript}
            familiar={familiar}
            busy={busy}
            readOnly={offlineReadOnly}
            foundTurnId={foundTurnId}
            feedbackContext={feedbackContext}
            expandedAvatarTurnId={expandedAvatarTurnId}
            setExpandedAvatarTurnId={setExpandedAvatarTurnId}
            onOpenUrl={onOpenUrl}
            onOpenPreview={onOpenPreview}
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
              const params = new URLSearchParams({ sessionId: threadSignalReport.sessionId });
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
      </ToolProjectRootContext.Provider>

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
            onClick={() => setReflectError(null)}
            aria-label="Dismiss reflection error"
          />
        </div>
      ) : null}

      {error ? (
        <ChatErrorStrip
          message={error}
          accessFix={accessRefusal ? {
            actions: accessRefusalActions({
              code: accessRefusal.code,
              requested: accessRefusal.requested,
              buildAccess,
              projectAccess: accessProject?.access ?? null,
              canGrant: Boolean(accessProject && lastFailedSend),
            }).filter((action) => action === "open-project-access" || Boolean(lastFailedSend)),
            familiarName: familiar.display_name,
            projectName: accessProject?.name ?? null,
            // Retry resends the refused Build turn unchanged, so it can only be
            // refused again. Runtime blockers keep Retry: it follows a runtime
            // switch in the composer (#6419).
            replacesRetry: accessRefusal.code === "project_write_access_required",
            busy: busy || accessActionBusy,
            onGrantWriteAndRetry: () => void grantChatProjectWrite(true),
            onRetryExplore: () => retryWithAccess("read"),
            onRetryBuild: () => retryWithAccess("full"),
            onOpenProjectAccess: () => window.dispatchEvent(new CustomEvent(CHAT_OPEN_PROJECTS_EVENT)),
          } : undefined}
          code={debugError?.code}
          localRefusal={debugError?.localRefusal}
          errorSeq={debugError?.seq ?? 0}
          failingTurn={
            debugError?.turnId ? turns.find((t) => t.id === debugError.turnId) ?? null : null
          }
          canRetry={!!lastFailedSend && !projectRootRequired}
          busy={busy}
          onRetry={retryLastSend}
          onOpenDebug={openDebug}
          onUseHarness={lastFailedSend ? handleUseHarnessFix : undefined}
          onOpenSetup={() => window.dispatchEvent(new CustomEvent("cave:onboarding-open"))}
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
              ? () => window.dispatchEvent(new CustomEvent(CHAT_OPEN_PROJECTS_EVENT))
              : privateStateProjectRoot
                ? () => {
                    const root = privateStateProjectRoot;
                    // Carry Retry’s original attachments and controls across Projects.
                    // Preserve the existing text draft unless something newer
                    // is typed there; attachments belong only to Retry.
                    const failed = lastFailedSend;
                    if (failed) {
                      projectsRetryOwnedRef.current = true;
                      projectsRetryCarry.save({ familiarId: familiar.id, chatId: retryChatId }, {
                        failed, message: error, root,
                        draft: { key: scopedDraftKey, text: input },
                        route: { sessionId, familiarId: familiar.id, projectRoot: activeProjectRoot, composerDraftKey, composeId: retryChatId, runtimeHost },
                      });
                    }
                    if (failed && !failed.promptOverride && failed.text.trim() && !input.trim()) {
                      setInput(failed.text);
                      writeComposerDraft(scopedDraftKey, failed.text);
                    }
                    // Latches cover a Projects tab that hasn't mounted yet.
                    // This chat's familiar goes along: a split or side chat
                    // can belong to a different one from the sidebar's.
                    markProjectsTabPending();
                    markProjectFocusPending(root, familiar.id);
                    // A side chat sits beside Home or Tasks, where nothing is
                    // listening for the Projects tab. Go to Chat first.
                    window.dispatchEvent(new CustomEvent("cave:navigate-mode", { detail: { mode: "chat" } }));
                    window.setTimeout(() => {
                      window.dispatchEvent(new CustomEvent(CHAT_OPEN_PROJECTS_EVENT));
                      window.dispatchEvent(new CustomEvent(CHAT_FOCUS_PROJECT_EVENT, { detail: { root, familiarId: familiar.id } }));
                    }, 0);
                  }
                : undefined
          }
          pickProjectOptions={
            projectRootRequired
              ? projects.map((project) => ({
                  id: project.id,
                  name: `${project.name} · ${projectAccessLabel(project.access!)}`,
                }))
              : undefined
          }
          onPickProject={projectRootRequired ? handlePickProjectFix : undefined}
          onRegisterProject={
            projectRootRequired && projects.length === 0
              ? overflowAddProject.beginAddProject
              : undefined
          }
          onStopEarlierRun={
            earlierRunSessionId && earlierRunSessionId === sessionId && earlierRunId
              ? () => void stopEarlierRun()
              : undefined
          }
          onDismiss={() => {
            projectsRetryCarry.drop();
            setLastFailedSend(null);
            setError(null);
            setDebugError(null);
            setAccessRefusal(null);
            setProjectAccessRoot(null);
            setProjectsFixNeeded(false);
            setFolderConfirm(null);
            setPrivateStateProjectRoot(null);
            setProjectRootRequired(false);
            setEarlierRunSessionId(null);
            setEarlierRunId(null);
            earlierRunErrorVersionRef.current += 1;
          }}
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
      {inlineComposer ? null : showDockedComposer ? composerNode : null}
      {voiceCallOpen && sessionId && !offlineReadOnly && (
        <VoiceCallOverlay
          familiar={familiar}
          sessionId={sessionId}
          onClose={() => {
            setVoiceCallOpen(false);
            // Voice new-chat: a call that ended with nothing said leaves an
            // empty pre-created conversation — discard it so the thread rail
            // stays clean. Safe: chat/send recreates the file on demand.
            // Target the session the overlay was auto-created FOR, captured
            // before the async discard — not the live `sessionId` prop,
            // which may have moved on if the user ⌘K-switched sessions while
            // the call was still up.
            const target = voiceAutoCreatedRef.current;
            voiceAutoCreatedRef.current = null;
            if (target) {
              void discardVoiceSessionIfEmpty(target).then((deleted) => {
                if (deleted) {
                  onSessionsChanged?.();
                  // Only yank the view back to compose when it's still
                  // parked on the session we just discarded — if the user
                  // has already switched away, leave them where they are.
                  if (target === sessionId) {
                    onSessionRemoved?.(target, "discarded");
                    onVoiceSessionDiscarded?.(target);
                  }
                }
              });
            }
          }}
        />
      )}
      <PromptSnippetsModal
        open={promptSnippetsOpen}
        onClose={() => setPromptSnippetsOpen(false)}
        prompts={prompts}
        onPick={(p) => {
          setPromptSnippetsOpen(false);
          insertPrompt(p);
        }}
      />
      <SaveTemplateModal
        open={saveTemplateSeed !== null}
        onClose={() => setSaveTemplateSeed(null)}
        initialBody={saveTemplateSeed ?? ""}
      />
      <AutoModeFeedbackModal
        open={autoFeedbackOpen}
        onClose={() => {
          setAutoFeedbackOpen(false);
          // The rating is the only thing still owed once a mission ends —
          // closing settles it either way so the prompt can't resurface.
          setAutoMission((prev) => {
            if (!prev) return prev;
            const settled = { ...prev, feedbackPending: false };
            writeAutoMission(sessionId, settled, typeof window === "undefined" ? null : window.localStorage);
            return settled;
          });
        }}
        familiarId={familiar.id}
        mission={autoMission?.mission ?? ""}
        outcome={autoMission?.outcome ?? null}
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
          <DebugPane
            sessionId={sessionId}
            session={session ?? null}
            familiar={familiar}
            turns={turns}
            streamHealth={streamHealth}
          />
        </div>
      </Modal>
    </section>
    </UiBlockHostContext.Provider>
  );
});

// ── TurnRow ────────────────────────────────────────────────────────────────────

// Split a prose run into ordered segments, replacing every complete renderable
// HTML/React fenced block with an inline ChatArtifactViewer. Text on either
// side of a block is preserved as markdown. Returns a single text segment when
// there's nothing renderable, so callers can detect "no artifacts".
function splitTextForArtifacts(
  text: string,
  ctx: { familiarId: string | null },
): MessageBubbleSegment[] {
  const blocks = extractArtifactBlocks(text);
  if (blocks.length === 0) return [{ kind: "text", text }];
  const out: MessageBubbleSegment[] = [];
  let cursor = 0;
  blocks.forEach((b, i) => {
    if (b.index > cursor) {
      const pre = text.slice(cursor, b.index);
      if (pre.trim()) out.push({ kind: "text", text: pre });
    }
    // Title from the prose since the PREVIOUS block (cursor), not the whole
    // message — otherwise every artifact in a multi-artifact turn inherits
    // the message's first line as its title.
    const preceding = text.slice(cursor, b.index).trim();
    const title = preceding ? titleFromPrompt(preceding) : "Canvas artifact";
    out.push({
      kind: "block",
      key: `artifact-${i}-${b.index}`,
      node: (
        <ChatArtifactViewer
          initialCode={b.code}
          kind={b.kind}
          title={title}
          familiarId={ctx.familiarId}
        />
      ),
    });
    cursor = b.index + b.length;
  });
  const tail = text.slice(cursor);
  if (tail.trim()) out.push({ kind: "text", text: tail });
  return out;
}

/**
 * Apply artifact extraction without crossing an already-mounted inline card.
 * Image decks split first so an explicit group can span GitHub/artifact
 * boundaries; subsequent extractors only refine the remaining prose spans.
 */
function splitSegmentsForArtifacts(
  segments: MessageBubbleSegment[],
  ctx: { familiarId: string | null },
): MessageBubbleSegment[] {
  return segments.flatMap((seg) => (seg.kind === "text" ? splitTextForArtifacts(seg.text, ctx) : [seg]));
}

// GitHub cards (design §1-2, cave-fpqx.6): further split the artifact-split
// text spans on `<coven:github …>` markers and bare-line github.com URLs,
// mounting an inline GitHubCard at each reference's position. Settled turns
// only — streaming strips markers (stripGitHubMarkers) and mounts cards on
// settle, the same contract canvas artifacts follow.
function splitSegmentsForGitHub(
  segments: MessageBubbleSegment[],
  onOpenUrl?: (url: string) => void,
  /** Threaded through so the card's composer can offer "Draft with <familiar>"
   *  — the card has no other way to learn who the turn's familiar is. */
  familiar?: { id: string; name: string } | null,
): MessageBubbleSegment[] {
  const out: MessageBubbleSegment[] = [];
  segments.forEach((seg, si) => {
    if (seg.kind !== "text") {
      out.push(seg);
      return;
    }
    const pieces = sliceGitHubBlocks(seg.text);
    if (pieces.length === 1 && pieces[0].kind === "text") {
      out.push(seg);
      return;
    }
    pieces.forEach((p, pi) => {
      if (p.kind === "text") {
        if (p.text.trim()) out.push({ kind: "text", text: p.text });
      } else if (p.kind === "action") {
        // Agent-proposed write (design §3): always a proposal card — never
        // auto-fired — regardless of the action kind's tier.
        out.push({
          kind: "block",
          key: `gh-action-${si}-${pi}-${p.action.kind}`,
          node: <GitHubActionCard action={p.action} />,
        });
      } else {
        out.push({
          kind: "block",
          key: `gh-${si}-${pi}-${descriptorUrl(p.descriptor)}`,
          node: <GitHubCard descriptor={p.descriptor} onOpenUrl={onOpenUrl} familiar={familiar} />,
        });
      }
    });
  });
  return out;
}

/**
 * Replace complete familiar-authored spec fences with document cards. This is
 * settled-turn only: while a familiar is still writing, the ordinary Markdown
 * path keeps the unfinished fence legible until its closing delimiter arrives.
 */
function splitSegmentsForSpecs(
  segments: MessageBubbleSegment[],
  onOpenUrl?: (url: string) => void,
): MessageBubbleSegment[] {
  return segments.flatMap<MessageBubbleSegment>((segment, segmentIndex) => {
    if (segment.kind !== "text") return [segment];
    return sliceSpecBlocks(segment.text).flatMap<MessageBubbleSegment>((piece, pieceIndex) => {
      if (piece.kind === "text") {
        return piece.text.trim()
          ? [{ kind: "text" as const, text: piece.text }]
          : [];
      }
      return [{
        kind: "block" as const,
        key: `${piece.spec.kind}-${segmentIndex}-${pieceIndex}-${piece.spec.title}`,
        node: <ChatSpecCard spec={piece.spec} onOpenUrl={onOpenUrl} />,
      }];
    });
  });
}

/**
 * Split prose segments again on `<coven:image …>` markers, mounting one
 * ImageCarousel per deck at the marker's position (src/lib/image-blocks.ts).
 * This runs before the GitHub/artifact splits so a grouped deck can span either
 * kind of inline block; those splitters only refine the remaining prose spans.
 */
function splitSegmentsForImages(segments: MessageBubbleSegment[]): MessageBubbleSegment[] {
  const out: MessageBubbleSegment[] = [];
  segments.forEach((seg, si) => {
    if (seg.kind !== "text") {
      out.push(seg);
      return;
    }

    const pieces = sliceImageBlocks(seg.text);
    if (pieces.length === 1 && pieces[0].kind === "text") {
      // `sliceImageBlocks` also removes a terminal incomplete marker. Preserve
      // that cleaned text when another block makes this segmented path render.
      out.push(pieces[0].text === seg.text ? seg : { ...seg, text: pieces[0].text });
      return;
    }
    pieces.forEach((p, pi) => {
      if (p.kind === "text") {
        if (p.text.trim()) out.push({ kind: "text", text: p.text });
      } else {
        out.push({
          kind: "block",
          key: `img-${si}-${pi}-${imageCarouselKey(p.carousel)}`,
          node: <ImageCarousel images={p.carousel.images} />,
        });
      }
    });
  });
  return out;
}

function splitSegmentsForApprove(
  segments: MessageBubbleSegment[],
  onSubmit: (text: string) => Promise<ApproveSubmissionResult>,
  disabledReason?: string,
  restoreMarkers: (text: string) => string = (text) => text,
): MessageBubbleSegment[] {
  return segments.flatMap((segment, segmentIndex) => {
    if (segment.kind !== "text") return [segment];
    return sliceApproveBlocks(restoreMarkers(segment.text)).map((piece, pieceIndex): MessageBubbleSegment =>
      piece.kind === "text"
        ? { kind: "text", text: piece.text }
        : {
            kind: "block",
            key: `approve-${segmentIndex}-${pieceIndex}-${approveRequestKey(piece.request)}`,
            node: (
              <ChatApproveCard
                request={piece.request}
                disabledReason={disabledReason}
                onSubmit={({ text }) => onSubmit(text)}
              />
            ),
          },
    );
  });
}

// Proposal-review receipts (#5520): evidence-only cards for a reviewer's
// verdict on a proposed action. Runs OUTERMOST in the segment chain so every
// earlier splitter sees the prose it always did; the card carries no handlers
// because it grants nothing.
function splitSegmentsForProposalReviews(
  segments: MessageBubbleSegment[],
): MessageBubbleSegment[] {
  return segments.flatMap((segment, segmentIndex) => {
    if (segment.kind !== "text") return [segment];
    return sliceProposalReviewBlocks(segment.text).map((piece, pieceIndex): MessageBubbleSegment =>
      piece.kind === "text"
        ? { kind: "text", text: piece.text }
        : {
            kind: "block",
            key: `proposal-review-${segmentIndex}-${pieceIndex}-${proposalReviewKey(piece.review)}`,
            node: <ProposalReviewCard review={piece.review} />,
          },
    );
  });
}

function splitSegmentsForPreviews(
  segments: MessageBubbleSegment[],
  onOpenPreview?: (url: string) => void,
  onOpenUrl?: (url: string) => void,
): MessageBubbleSegment[] {
  return segments.flatMap<MessageBubbleSegment>((segment, segmentIndex) => {
    if (segment.kind !== "text") return [segment];
    return slicePreviewBlocks(segment.text).flatMap<MessageBubbleSegment>((piece, pieceIndex) => {
      if (piece.kind === "text") {
        return piece.text.trim()
          ? [{ kind: "text" as const, text: piece.text }]
          : [];
      }
      return [{
        kind: "block" as const,
        key: `preview-${segmentIndex}-${pieceIndex}-${piece.preview.url}`,
        node: (
          <ChatPreviewCard
            preview={piece.preview}
            onOpenPreview={onOpenPreview}
            onOpenUrl={onOpenUrl}
          />
        ),
      }];
    });
  });
}

// ── Transcript rows (cave-likl perf) ─────────────────────────────────────────
// The grouped-turn shapes built by ChatView's `groupedTurns` memo.
/**
 * Per-row actions the transcript needs from ChatView. Routed through a
 * "latest ref" (`transcriptHandlersRef`, reassigned every ChatView render)
 * instead of props: the closures read live component state (busy, turns,
 * attachments, …), so prop-passing them would either defeat the memo (fresh
 * identity every keystroke) or go stale behind a comparator that skips
 * function props. Reading `handlersRef.current` at CALL time always hits the
 * newest closure while keeping every prop of TranscriptRows referentially
 * stable across keystroke/caret/hover re-renders.
 */
type TranscriptHandlers = {
  siblingsFor: (turnId: string) => { siblings: Turn[]; index: number };
  switchBranch: (turnId: string, dir: -1 | 1) => Promise<void>;
  editTurnInComposer: (turn: Turn) => void;
  regenerateFor: (turn: Turn) => (() => void) | undefined;
  replyFor: (turn: Turn) => (() => void) | undefined;
  askAboutFor: (turn: Turn) => ((quote: string) => void) | undefined;
  readerPromptFor: (turn: Turn) => { text: string; createdAt?: string } | undefined;
  rerunWithFor: (turn: Turn) => ((prompt: string) => void) | undefined;
  cancelSend?: () => void;
  send: (override?: string) => Promise<void>;
  approveAutoMission: () => void;
  denyAutoMission: () => void;
  sendApprovalAnswers: (turnId: string, text: string) => Promise<ApproveSubmissionResult>;
  approvalUnavailableReason: (turnId: string) => string | undefined;
};

/**
 * The transcript row loop, extracted from ChatView's JSX and memoized
 * (cave-likl). ChatView keeps 60+ pieces of state whose updates have nothing
 * to do with the transcript — every composer keystroke, caret move, menu
 * toggle and poll tick re-ran this 60-row mapping loop (per-row closures,
 * sibling lookups, presence recomputation, TurnRow comparator × rows). All
 * props below are referentially stable across those renders, so React.memo
 * skips the whole subtree; the rows re-render only when the transcript data
 * itself changes (activePath/groupedTurns identity), an action's presence
 * input flips (`busy`), or row-affecting UI state moves (find highlight,
 * avatar expansion).
 *
 * NOTE for presence semantics: `regenerateFor` hides the Regenerate action
 * while `busy` — `busy` must stay a prop so the flip re-renders the rows even
 * though the handler itself is read through the ref.
 */
const TranscriptRows = memo(function TranscriptRows({
  groupedTurns,
  turnIndexMap,
  allTurns,
  windowStart,
  foldOpen,
  onToggleFold,
  onPage,
  familiar,
  busy,
  readOnly,
  foundTurnId,
  feedbackContext,
  expandedAvatarTurnId,
  setExpandedAvatarTurnId,
  onOpenUrl,
  onOpenPreview,
  handlersRef,
  autoMission,
}: {
  groupedTurns: TranscriptGroup[];
  turnIndexMap: Map<string, number>;
  allTurns: Turn[];
  autoMission: AutoMissionRecord | null;
  windowStart: number | null;
  /** Earlier-turns fold (cave-u5lq7): closed hides everything but the recent
   *  exchange. Opening it enters bounded paging, not unlimited mounting. */
  foldOpen: boolean;
  onToggleFold: () => void;
  onPage: (direction: -1 | 1) => void;
  familiar: Familiar;
  busy: boolean;
  readOnly: boolean;
  foundTurnId: string | null;
  feedbackContext: FeedbackContext;
  expandedAvatarTurnId: string | null;
  setExpandedAvatarTurnId: React.Dispatch<React.SetStateAction<string | null>>;
  onOpenUrl?: (url: string) => void;
  onOpenPreview?: (url: string) => void;
  handlersRef: React.RefObject<TranscriptHandlers>;
}) {
  const handlers = () => handlersRef.current;
  // Earlier-turns fold ("Chat Session - Prototype.dc.html", cave-u5lq7). The
  // fold's count is computed over the WHOLE transcript, never over the capped
  // slice — a pill reading "54 earlier turns" on a 200-turn thread would be
  // reporting the render cap, not the conversation.
  const fold = chatTranscriptFold(groupedTurns);
  const folded = fold.hiddenTurns > 0 && !foldOpen;
  // Even finding or browsing a distant turn never mounts outside this window.
  // The closed fold is smaller still. Voice calls remain atomic groups.
  const window = chatTranscriptWindow(groupedTurns.length, windowStart);
  const renderGroups = folded
    ? groupedTurns.slice(fold.startIndex)
    : groupedTurns.slice(window.start, window.end);
  const latestAssistantId =
    allTurns.findLast((turn) => turn.role === "assistant")?.id ?? null;
  // Prose-dimming hint ("Chat Session - Prototype.dc.html", cave-4akqc): below
  // a CLOSED fold the first visible turns sit slightly dimmed, suggesting the
  // transcript continues above. Purely visual - the DOM and accessibility
  // tree are unchanged - so it must also be a hover/focus restore, and the
  // reduced-transparency preference disables it entirely (see
  // session-chrome.css). Computed over the rendered slice so the cap path
  // never fades anything either: the hint belongs to the fold alone.
  const fadedGroups = chatFoldFadedGroupIndexes(renderGroups, folded);
  const rows = renderGroups.map((g, groupIndex) => {
    if (g.kind === "single") {
      const t = g.turn;
      const i = turnIndexMap.get(t.id) ?? -1;
      const prev = allTurns[i - 1];
      // "Chat Session - Prototype.dc.html" (cave-n3jg2): a long pause gets a
      // named rule across the column. The transcript already revealed a
      // timestamp here; the divider says what the timestamp only implies —
      // that the turns above and below are separate sittings.
      // …but never on the FIRST rendered row. Its `prev` is a turn the reader
      // cannot see — folded away, or below the render cap — so the rule would
      // measure a pause against nothing, and it lands one line under the fold
      // pill, which is already the boundary there (design language §8: one
      // hairline per boundary).
      const gapLabel = groupIndex === 0 ? null : chatTurnGapLabel(prev?.createdAt, t.createdAt);
      const showTimestamp = (() => {
        if (!t.createdAt) return false;
        if (!prev?.createdAt) return true;
        const gap = new Date(t.createdAt).getTime() - new Date(prev.createdAt).getTime();
        if (!Number.isFinite(gap)) return true;
        if (gap >= 10 * 60 * 1000) return true;
        return prev.role !== t.role;
      })();
      const singleBranchNav = (() => {
        if (readOnly) return undefined;
        const { siblings, index } = handlers().siblingsFor(t.id);
        if (siblings.length <= 1) return undefined;
        return {
          index,
          total: siblings.length,
          onPrev: () => void handlers().switchBranch(t.id, -1),
          onNext: () => void handlers().switchBranch(t.id, 1),
        };
      })();
      const row = (
        <TurnRow
          key={t.id}
          turn={t}
          familiar={familiar}
          announceLifecycle={t.id === latestAssistantId}
          foldFaded={fadedGroups.has(groupIndex)}
          showTimestamp={showTimestamp}
          found={foundTurnId === t.id}
          onEdit={!readOnly && t.role === "user" && t.text.trim() ? () => handlers().editTurnInComposer(t) : undefined}
          onRegenerate={readOnly ? undefined : handlers().regenerateFor(t)}
          onReply={readOnly ? undefined : handlers().replyFor(t)}
          onAskAbout={readOnly ? undefined : handlers().askAboutFor(t)}
          readerPrompt={handlers().readerPromptFor(t)}
          onRerunWith={readOnly ? undefined : handlers().rerunWithFor(t)}
          onOpenUrl={onOpenUrl}
          onOpenPreview={onOpenPreview}
          onRequest={readOnly ? undefined : (prompt) => void handlers().send(prompt)}
          approvalDisabledReason={readOnly
            ? "Offline copies are read only. Reconnect before answering."
            : busy
              ? "Wait for the current response before sending answers."
              : allTurns.at(-1)?.id !== t.id
                ? "This request is from an earlier turn. Reply in the composer instead."
                : t.persistedTurnId === null ? APPROVAL_RELOAD_REQUIRED : undefined}
          handlersRef={handlersRef}
          feedbackContext={readOnly ? undefined : feedbackContext}
          expanded={expandedAvatarTurnId === t.id}
          onToggleAvatar={() => setExpandedAvatarTurnId((cur) => (cur === t.id ? null : t.id))}
          branchNav={singleBranchNav}
          autoApprovalPending={isAutoApprovalPending(autoMission, allTurns, t.id)}
        />
      );
      if (!gapLabel) return row;
      return (
        <Fragment key={t.id}>
          {/* Decorative: the pause is already legible from the timestamp the
              same condition reveals on the turn below, so a screen reader
              hearing this twice would be noise. */}
          <div className="cave-chat-turn-gap" aria-hidden="true">
            <span className="cave-chat-turn-gap__rule" />
            <span className="cave-chat-turn-gap__label">{gapLabel}</span>
            <span className="cave-chat-turn-gap__rule" />
          </div>
          {row}
        </Fragment>
      );
    }
    const mm = String(Math.floor(g.durationSec / 60)).padStart(2, "0");
    const ss = String(g.durationSec % 60).padStart(2, "0");
    return (
      <div key={g.turns[0]?.id ?? g.callId} className="cave-chat-voice-call-group">
        <div className="cave-chat-voice-call-header">
          <span aria-hidden>📞</span>
          Voice call · {mm}:{ss}
        </div>
        {g.turns.map((t) => {
          const i = turnIndexMap.get(t.id) ?? -1;
          const prev = allTurns[i - 1];
          const showTimestamp = (() => {
            if (!t.createdAt) return false;
            if (!prev?.createdAt) return true;
            const gap = new Date(t.createdAt).getTime() - new Date(prev.createdAt).getTime();
            if (!Number.isFinite(gap)) return true;
            if (gap >= 10 * 60 * 1000) return true;
            return prev.role !== t.role;
          })();
          const groupBranchNav = (() => {
            if (readOnly) return undefined;
            const { siblings, index } = handlers().siblingsFor(t.id);
            if (siblings.length <= 1) return undefined;
            return {
              index,
              total: siblings.length,
              onPrev: () => void handlers().switchBranch(t.id, -1),
              onNext: () => void handlers().switchBranch(t.id, 1),
            };
          })();
          return (
            <TurnRow
              key={t.id}
              turn={t}
              familiar={familiar}
              announceLifecycle={t.id === latestAssistantId}
              foldFaded={fadedGroups.has(groupIndex)}
              showTimestamp={showTimestamp}
              found={foundTurnId === t.id}
              onEdit={!readOnly && t.role === "user" && t.text.trim() ? () => handlers().editTurnInComposer(t) : undefined}
              onRegenerate={readOnly ? undefined : handlers().regenerateFor(t)}
              onReply={readOnly ? undefined : handlers().replyFor(t)}
              onAskAbout={readOnly ? undefined : handlers().askAboutFor(t)}
              readerPrompt={handlers().readerPromptFor(t)}
              onRerunWith={readOnly ? undefined : handlers().rerunWithFor(t)}
              onOpenUrl={onOpenUrl}
              onOpenPreview={onOpenPreview}
              onRequest={readOnly ? undefined : (prompt) => void handlers().send(prompt)}
              approvalDisabledReason={readOnly
                ? "Offline copies are read only. Reconnect before answering."
                : busy
                  ? "Wait for the current response before sending answers."
                  : allTurns.at(-1)?.id !== t.id
                    ? "This request is from an earlier turn. Reply in the composer instead."
                    : t.persistedTurnId === null ? APPROVAL_RELOAD_REQUIRED : undefined}
              handlersRef={handlersRef}
              feedbackContext={readOnly ? undefined : feedbackContext}
              expanded={expandedAvatarTurnId === t.id}
              onToggleAvatar={() => setExpandedAvatarTurnId((cur) => (cur === t.id ? null : t.id))}
              branchNav={groupBranchNav}
              autoApprovalPending={isAutoApprovalPending(autoMission, allTurns, t.id)}
            />
          );
        })}
      </div>
    );
  });
  const paged = !folded && (window.start > 0 || window.end < groupedTurns.length);
  // The fold leads the transcript in both states: closed it names what is
  // hidden, open it names the way back. The visual stays one full-width seam;
  // the count remains available through its accessible name and title.
  return [
    fold.hiddenTurns > 0 ? <div key="__chat-fold" className="cave-chat-fold">
      <button data-disclosure-trigger="verb"
        type="button"
        className="cave-chat-fold__trigger focus-ring"
        aria-expanded={foldOpen}
        aria-label={chatFoldAriaLabel(fold.hiddenTurns, foldOpen)}
        title={chatFoldLabel(fold.hiddenTurns, foldOpen)}
        onClick={onToggleFold}
      >
        {foldOpen ? "Hide earlier turns" : chatFoldLabel(fold.hiddenTurns, false)}
      </button>
    </div> : null,
    paged ? (
      <div key="__chat-earlier" className="flex flex-wrap items-center justify-center gap-2 py-2">
        <Button
          variant="ghost"
          size="sm"
          className="focus-ring"
          aria-disabled={window.start === 0}
          onClick={() => { if (window.start > 0) onPage(-1); }}
        >
          Show earlier turns
        </Button>
        <span className="text-xs text-[var(--text-muted)]" title="Voice calls stay together in one group">
          Groups {window.start + 1}–{window.end} of {groupedTurns.length}
        </span>
      </div>
    ) : null,
    ...rows,
    paged ? (
      <div key="__chat-newer" className="flex justify-center py-2">
        <Button
          variant="ghost"
          size="sm"
          className="focus-ring"
          aria-disabled={window.end === groupedTurns.length}
          onClick={() => { if (window.end < groupedTurns.length) onPage(1); }}
        >
          Show newer turns
        </Button>
      </div>
    ) : null,
  ];
});

// CHAT-D3-07 perf: the implementation is memoized as `TurnRow` below, so a
// streamed token re-renders only the streaming row rather than every settled
// row in the thread (settled turns keep a stable `turn` reference because
// setTurns replaces just the changed turn). See `areTurnRowPropsEqual`.
function TurnRowImpl({
  turn,
  familiar,
  announceLifecycle,
  showTimestamp = true,
  found = false,
  foldFaded = false,
  onEdit,
  onRegenerate,
  onReply,
  onAskAbout,
  readerPrompt,
  onRerunWith,
  onOpenUrl,
  onOpenPreview,
  expanded = false,
  onToggleAvatar,
  onRequest,
  approvalDisabledReason,
  handlersRef,
  feedbackContext,
  branchNav,
  autoApprovalPending = false,
}: {
  turn: Turn;
  /** User-authored artifact feedback remains a normal chat send. */
  onRequest?: (prompt: string) => void;
  approvalDisabledReason?: string;
  /** Stable latest-ref for stream controls; avoids a fresh Stop callback prop. */
  handlersRef: React.RefObject<TranscriptHandlers>;
  familiar: Familiar;
  announceLifecycle: boolean;
  showTimestamp?: boolean;
  /** CHAT-D9-04: true while this turn is the just-jumped-to find match —
   *  applies the temporary cave-turn-found highlight flash. */
  found?: boolean;
  /** Prose-dimming hint (cave-4akqc): first visible turns below a closed fold
   *  render slightly dimmed. Visual only; hover/focus and reduced-transparency
   *  restore full contrast. */
  foldFaded?: boolean;
  /** CHAT-D6-01: present only on user turns — loads the turn into the composer. */
  onEdit?: () => void;
  /** CHAT-D6-02: present only on settled assistant turns with a preceding user turn. */
  onRegenerate?: () => void;
  /** Reply to Chat: present on settled, non-empty turns of either role —
   *  stages this turn as the composer's quoted reply target. */
  onReply?: () => void;
  /** Ask about a passage selected in the Expand reader — stages the selection
   *  as the composer's quoted reply target. Assistant turns only. */
  onAskAbout?: (quote: string) => void;
  /** The prompt that produced this answer, echoed above it in the reader. */
  readerPrompt?: { text: string; createdAt?: string };
  /** Rerun the turn from an edited prompt. Absent while busy or off the tip,
   *  which is what hides the reader's Edit affordance. */
  onRerunWith?: (prompt: string) => void;
  onOpenUrl?: (url: string) => void;
  onOpenPreview?: (url: string) => void;
  expanded?: boolean;
  onToggleAvatar?: () => void;
  /** Model/runtime stamp for thumbs votes (per-model analytics). */
  feedbackContext?: FeedbackContext;
  /** Branch navigator: shown when this turn has siblings (alternate branches). */
  branchNav?: { index: number; total: number; onPrev: () => void; onNext: () => void };
  /** True when this turn's `needs-approval` marker is the live, unanswered one —
   *  the AutoStatusCard then renders the approve/deny affordance. */
  autoApprovalPending?: boolean;
}) {
  const profileSnapshot = useUserProfile();
  const operatorDisplayName = userDisplayName(profileSnapshot?.profile);
  // Tool UI keeps the same render slots for the turn's lifetime: non-edit calls
  // stay in one compact ToolGroup above the answer, while edit cards stay below
  // it. Settlement updates those instances instead of relocating them.
  // Chat timestamp format (12h/24h clock + MM.DD/DD.MM/Off date) — a user
  // preference; the model/cwd/duration that used to sit here now live only in
  // the debug pane's per-turn JSON.
  const dtPrefs = useDateTimePrefs();

  // Click-away dismissal for the inline familiar card. Hooks are placed here
  // (before any early return) so React's rules-of-hooks are never violated.
  const avatarWrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!expanded) return;
    const onDown = (e: PointerEvent) => {
      if (avatarWrapRef.current && !avatarWrapRef.current.contains(e.target as Node)) {
        onToggleAvatar?.();
      }
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [expanded, onToggleAvatar]);

  // Focus management for the inline familiar card.
  // When the card opens, move focus to its close button; when it closes,
  // return focus to the avatar button that triggered it.
  const avatarBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasAvatarExpandedRef = useRef(false);
  useEffect(() => {
    if (expanded && !wasAvatarExpandedRef.current) {
      // opened → focus the card's first focusable (close button)
      const closeBtn = avatarWrapRef.current?.querySelector<HTMLElement>(".familiar-inline-card__close");
      closeBtn?.focus();
    } else if (!expanded && wasAvatarExpandedRef.current) {
      // closed → return focus to the avatar button
      avatarBtnRef.current?.focus();
    }
    wasAvatarExpandedRef.current = expanded;
  }, [expanded]);

  // Stable identity: the GitHub card's composer keys a useMemo off this object,
  // so a fresh literal per render would rebuild its command tree every commit.
  const ghFamiliar = useMemo(
    () => ({ id: familiar.id, name: familiar.display_name }),
    [familiar.id, familiar.display_name],
  );
  const rawText = turn.role === "assistant" ? turn.text : "";
  const pending = turn.role === "assistant" && Boolean(turn.pending);
  // Main Chat accepts authoritative assistant_replace events in addition to
  // accumulated chunks. Buffer the raw protocol source in replacement-safe mode,
  // then project markers; treating the already-projected visible text as
  // append-only would retain text that a correction deliberately removed.
  const presentedRawText = useStreamingPresentationSource(
    rawText,
    pending,
    { sourceMode: "replaceable" },
  );

  if (turn.role === "system" || turn.role === "user") {
    const recency = showTimestamp && turn.createdAt ? formatChatRecency(turn.createdAt, dtPrefs) : "";
    const exactTime = turn.createdAt ? formatTimestamp(turn.createdAt, dtPrefs) : "";
    return (
      <div
        data-turn-id={turn.id}
        className={`cave-linear-turn cave-linear-turn--${turn.role}${found ? " cave-turn-found" : ""}${foldFaded ? " cave-linear-turn--fold-faded" : ""}`}
      >
        <div className="cave-linear-turn-content cave-linear-turn-content--with-avatar">
          {turn.role === "user" ? (
            <UserChatAvatar className="cave-linear-turn-avatar cave-linear-turn-avatar--human" />
          ) : (
            <div className="cave-linear-turn-avatar cave-linear-turn-avatar--system" aria-hidden="true">
              <Icon name="ph:terminal-window" width={15} height={15} />
            </div>
          )}
          <div className="cave-linear-turn-right">
            <div className="cave-linear-turn-meta cave-linear-turn-meta--identity">
              <span className="cave-linear-turn-name">{turn.role === "user" ? operatorDisplayName : "System"}</span>
              {recency ? (
                <time className="cave-linear-turn-recency" dateTime={turn.createdAt} title={exactTime}>
                  {recency}
                </time>
              ) : null}
              {turn.attachments?.length ? <span className="cave-linear-turn-recency">{turn.attachments.length} file{turn.attachments.length === 1 ? "" : "s"}</span> : null}
            </div>
            <div className="cave-linear-turn-body">
              <MessageBubble
                role={turn.role}
                content={turn.text || (turn.attachments?.length ? "Attached files" : "")}
                timestamp={turn.createdAt}
                showTimestamp={false}
                pending={turn.pending}
                onEdit={onEdit}
                onReply={onReply}
                onOpenUrl={onOpenUrl}
                branchNav={branchNav}
              />
              {/* An image or playable clip you attached renders as itself,
                  matching the assistant path — the chip list only carries what
                  has nothing to show (text files, oversize/undelivered). */}
              {turn.attachments?.length ? (
                <>
                  <InlineImageAttachments attachments={turn.attachments} />
                  <InlineMediaAttachments attachments={turn.attachments} />
                  {turn.attachments.some((a) => !isInlineImageAttachment(a) && !isInlineMediaAttachment(a)) ? (
                    <AttachmentList attachments={turn.attachments.filter((a) => !isInlineImageAttachment(a) && !isInlineMediaAttachment(a))} />
                  ) : null}
                </>
              ) : null}
              {/* Bare-line GitHub URLs in a user message unfurl into cards
                  beneath the bubble (attachment idiom) — the headline "paste a
                  PR link" gesture (design §1). User turns only, never system. */}
              {(() => {
                const ghRefs = turn.role === "user" ? unfurlUserMessage(turn.text) : [];
                const skillInvocation = turn.role === "user" ? parseSkillInvocation(turn.text) : null;
                return ghRefs.length || skillInvocation ? (
                  <div className="mt-2 space-y-2">
                    {skillInvocation ? (
                      // Deterministic /skill card (design §5): the app built
                      // this prompt itself, so no marker is needed to know a
                      // skill was invoked. Live stage arrives via the
                      // assistant turn's own <coven:skill> cards.
                      <SkillStageCard name={skillInvocation.name} note={skillInvocation.args} />
                    ) : null}
                    {ghRefs.map((d) => (
                      <GitHubCard key={descriptorUrl(d)} descriptor={d} onOpenUrl={onOpenUrl} familiar={ghFamiliar} />
                    ))}
                  </div>
                ) : null;
              })()}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const currentProjection = extractChatRenderedText(turn.text, { pending: Boolean(turn.pending) });
  const {
    visible,
    cardText: visibleWithGh,
    inlineReasoning,
    skillUpdates,
    autoStatusUpdate,
    authoredResults,
    attentionRequest,
    nextPaths,
  } = currentProjection;
  const durableAttentionRequest = attentionRequest ?? turn.responseMetadata?.attentionRequest ?? null;
  const presentedProjection = extractChatRenderedText(
    presentedRawText,
    { pending },
  );
  const reasoning = turn.reasoning?.trim() || inlineReasoning;
  const reasoningBlocks = normalizeReasoningBlocks(turn.reasoningBlocks);
  const timeline = chatActivityTimeline(pending ? presentedRawText : turn.text, turn.tools, reasoningBlocks);
  const turnStatus = turn.lifecycle ?? (turn.error ? "failed" : turn.pending ? "streaming" : "complete");
  const streamingModel = createStreamingTurnViewModel({
    turnId: turn.id,
    visibleText: pending ? presentedProjection.visible : visible,
    pending,
    lifecycle: turnStatus,
    failed: Boolean(turn.error),
    progress: turn.progress,
    tools: turn.tools,
    authoredResults,
    verifiedResults: verificationEvidenceFromTools(turn.tools),
  });
  // CHAT-D12-01: while this turn's own live indicator is showing (pending, no
  // visible text yet), a Queued/Connecting/Writing chip in the same meta row
  // duplicates it — suppress the chip until text flows or the turn settles.
  // Settled chips never hit this (pending is false by then), so the Failed
  // chip that anchors the Retry pill (#416/#420) always renders.
  const indicatorVisible = Boolean(turn.pending) && !visible && !reasoning && !reasoningBlocks?.length;

  const bubbleSegments: MessageBubbleSegment[] | undefined = segmentTurn(
    presentedProjection.visible,
    turn.tools,
  )?.map((segment, index) =>
    segment.kind === "text"
      ? { kind: "text" as const, text: segment.text }
      : {
          kind: "block" as const,
          key: `tools-${segment.tools[0]?.id ?? index}`,
          node: <ToolRuns tools={segment.tools} />,
        },
  );

  // Auto-detect renderable artifacts only after settlement. Streaming keeps the
  // ordinary markdown path until markers and fences are complete.
  const artifactCtx = { familiarId: familiar.id };
  const richProseSegments = (cardText: string): MessageBubbleSegment[] => {
    const protectedQuestions = protectApproveMarkers(cardText);
    const split = splitSegmentsForProposalReviews(
      splitSegmentsForGitHub(
        splitSegmentsForArtifacts(
          splitSegmentsForApprove(
            splitSegmentsForImages(
              splitSegmentsForPreviews(
                splitSegmentsForSpecs(splitSegmentsForUiBlocks([{ kind: "text", text: protectedQuestions.text }]), onOpenUrl),
                onOpenPreview,
                onOpenUrl,
              ),
            ),
            (text) => handlersRef.current.sendApprovalAnswers(turn.id, text),
            approvalDisabledReason,
            (text) => protectedQuestions.restore(text, true),
          ),
          artifactCtx,
        ),
        onOpenUrl,
        ghFamiliar,
      ),
    );
    return split;
  };
  let renderSegments: MessageBubbleSegment[] | undefined;
  let rehydratedResearchBlock: MessageBubbleSegment | undefined;
  if (turn.pending) {
    // Streaming: interleave tool blocks inline at their chronological offset so
    // you can watch them run as live feedback.
    renderSegments = bubbleSegments;
  } else {
    // Retain the complete rich projection for legacy layout, durable actions
    // and meaningful-output detection. The timeline reuses these same
    // splitters for each intact prose span. Image splitting runs first, while
    // every marker is still in one prose span, so `group` decks can cross an
    // artifact or GitHub card. The later splitters refine only the remaining
    // prose. MessageBubble still owns `visible` as the complete durable source;
    // this splitter output owns only the settled inline presentation.
    // Keep prompt/option backticks opaque to sibling Markdown-based parsers
    // without splitting image groups that span a question card.
    const split = richProseSegments(visibleWithGh);
    renderSegments = split.some((segment) => segment.kind === "block") ? split : undefined;

    // A /research-started run leaves no <coven:research> marker in the turn
    // text — the run id is persisted on the turn instead. Rehydrate the inline
    // projection from the canonical mission API through the bootstrap snapshot
    // so the card survives reload and stays a view of the same run the Research
    // Desk works on (#4808).
    const researchRunId = turn.researchRunId;
    if (turn.role === "assistant" && researchRunId && currentProjection.researchRuns.length === 0) {
      const researchBlock: MessageBubbleSegment = {
        kind: "block",
        key: `research-${researchRunId}`,
        node: (
          <div className="my-3">
            <ResearchRunInlineCard snapshot={researchRunBootstrapSnapshot(researchRunId)} />
          </div>
        ),
      };
      rehydratedResearchBlock = researchBlock;
      renderSegments = renderSegments
        ? [...renderSegments, researchBlock]
        : [{ kind: "text", text: visible }, researchBlock];
    }
  }

  // Per-turn provenance peek (see turnMetaPeekTitle): the model/cwd/duration
  // that used to sit inline here now live only in the debug pane, so a quiet
  // hover affordance brings them back for THIS turn on demand. Skipped while
  // streaming (the header MetaLine already narrates the live turn).
  const metaPeek = turn.pending ? null : turnMetaPeekTitle(turn);

  const recency = showTimestamp && turn.createdAt ? formatChatRecency(turn.createdAt, dtPrefs) : "";
  const exactTime = turn.createdAt ? formatTimestamp(turn.createdAt, dtPrefs) : "";

  // Legacy turns keep their existing edit/non-edit partition. Ordered turns
  // mount each tool at its first-observation position. Codex
  // file-edit cards (Edit/Write/etc. with a target file) stay VISIBLE inline
  // below the prose — they're the actionable output (Review/Undo), so they
  // must not be buried in a collapsed rollup. All OTHER tool activity (reads,
  // greps, bash, …) collapses into the ONE work line ABOVE the answer
  // ("<N> calls · <categories>"). These partitions do not depend on pending,
  // so React updates the same instances when the turn settles.
  const isEditCard = (t: ToolEvent) => toolInputAsDiff(t.name, t.input) != null;
  const settledTools = !turn.pending && turn.tools?.length ? turn.tools : [];
  const editCards = settledTools.filter(isEditCard);
  const otherTools = settledTools.filter((t) => !isEditCard(t));
  // Reasoning follows the saved Show thinking preference independently of the
  // lazy, collapsed activity rollup (#5454, #5765).
  const renderReasoning = (block: NonNullable<typeof reasoningBlocks>[number]) => (
    <ReasoningBlock key={block.id} plainText
      reasoning={block.text ?? (block.unavailableReason === "provider-withheld" ? "Provider withheld this summary." : block.phase === "running" && pending ? "Summary in progress." : "Summary unavailable.")}
      // A placeholder describes a missing summary; its length is not one (#6057).
      countWords={block.text !== undefined}
      pending={block.phase === "running" && pending}
      label={block.representation === "provider-progress" ? "Provider progress" : block.representation === "application-activity" ? "Activity description" : block.representation === "legacy-unverified" ? "Unverified reasoning text" : "Reasoning summary"}
      source={`${block.observation.producer.harness} · ${block.observation.source === "runtime-report" ? "provider report" : "Cave observation"}`}
    />
  );
  const reasoningContent =
    (!timeline && reasoningBlocks?.length) || reasoning || indicatorVisible
      ? (
          <div data-main-chat-reasoning={true}>
            {!timeline ? reasoningBlocks?.map(renderReasoning) : null}
            {reasoning ? (
              <ReasoningBlock
                reasoning={reasoning}
                label="Unverified reasoning text"
                source="Legacy or tagged text; provider provenance unavailable."
                durationMs={turn.durationMs}
                pending={pending}
              />
            ) : null}
            {indicatorVisible ? (
              <ThinkingIndicator label="Thinking" startedAt={turn.createdAt ? new Date(turn.createdAt).getTime() : undefined} />
            ) : null}
          </div>
        )
      : undefined;
  const activityDetails =
    turn.progress?.length
    || (!timeline && pending && bubbleSegments?.some((segment) => segment.kind === "block"))
    || (!timeline && !pending && otherTools.length)
      ? (
          <div data-main-chat-activity-details={true}>
            {turn.progress?.length ? (
              <ProgressGroup progress={turn.progress} pending={pending} />
            ) : null}
            {!timeline && pending
              ? bubbleSegments?.map((segment) =>
                  segment.kind === "block"
                    ? <div key={segment.key} className="my-2">{segment.node}</div>
                    : null,
                )
              : null}
            {!timeline && !pending && otherTools.length ? (
              <ToolGroup tools={otherTools} />
            ) : null}
          </div>
        )
      : undefined;

  const proseContent =
    !pending
      ? renderSegments
        ? renderSegments.map((segment, index) =>
            segment.kind === "text" ? (
              <ProgressiveMarkdownBlock
                key={`rich-prose-${index}`}
                text={segment.text}
              />
            ) : (
              <div key={segment.key} className="my-2">{segment.node}</div>
            ),
          )
        : <ProgressiveMarkdownBlock text={visible} />
      : undefined;
  const transcriptContent = timeline ? <>
    {reasoningContent}
    <ChatTurnTimeline entries={timeline} renderTool={(tool) => <ToolBlock tool={tool} />}
      renderReasoning={renderReasoning}
      renderText={(text, key, trailing) => {
        const projection = extractChatRenderedText(text, { pending });
        if (pending) {
          const blocks = partitionStreamingMarkdown(projection.visible, { turnId: key, settled: !trailing });
          return <UiBlockStateScope key={key}><StreamingMarkdownBlocks {...blocks} live={trailing} /></UiBlockStateScope>;
        }
        return <UiBlockStateScope key={key}>{richProseSegments(projection.cardText).map((segment, index) => segment.kind === "text"
          ? <ProgressiveMarkdownBlock key={`prose-${index}`} text={segment.text} />
          : <div key={segment.key} className="my-2">{segment.node}</div>)}</UiBlockStateScope>;
      }} />
    {rehydratedResearchBlock?.kind === "block" ? rehydratedResearchBlock.node : null}
  </> : undefined;
  const showEmptySuccessfulFallback = shouldUseEmptySuccessfulFallback({
    emptySuccessful: streamingModel.emptySuccessful,
    visibleProse: visible,
    hasRichBlocks: renderSegments?.some((segment) => segment.kind === "block") ?? false,
    resultCount: streamingModel.results.length,
    attachmentCount: turn.attachments?.length ?? 0,
    skillUpdateCount: skillUpdates.length,
    hasAutoStatusUpdate: autoStatusUpdate != null,
    editCardCount: editCards.length,
    followUpCount: nextPaths.length,
    hasAttentionRequest: durableAttentionRequest != null,
  });

  const retryResponse = turn.error ? onRegenerate : undefined;
  const retryFromSkillRun = skillUpdates.some(({ stage }) => stage === "error")
    ? retryResponse
    : undefined;
  const supplementaryContent = (
    <div data-main-chat-supplementary-content={true}>
      <ResponseRunDetails metadata={turn.responseMetadata} />
      {/* Agent-produced inline attachments: images render full-bleed
          (e.g. /image generations), audio/video mount as players, and
          everything else stays a file chip that opens the lightbox. */}
      {turn.attachments?.length ? (
        <>
          <InlineImageAttachments attachments={turn.attachments} />
          <InlineMediaAttachments attachments={turn.attachments} />
          {turn.attachments.some((a) => !isInlineImageAttachment(a) && !isInlineMediaAttachment(a)) ? (
            <AttachmentList attachments={turn.attachments.filter((a) => !isInlineImageAttachment(a) && !isInlineMediaAttachment(a))} />
          ) : null}
        </>
      ) : null}
      <SkillRunSummary skills={skillUpdates} live={pending} onRetryResponse={retryFromSkillRun} />
      {autoStatusUpdate ? (
        <div className="mt-2">
          <AutoStatusCard
            state={autoStatusUpdate.state}
            note={autoStatusUpdate.note}
            onApprove={autoApprovalPending ? () => handlersRef.current?.approveAutoMission() : undefined}
            onDeny={autoApprovalPending ? () => handlersRef.current?.denyAutoMission() : undefined}
          />
        </div>
      ) : null}
      {/* Edit cards stay visible rather than being buried in activity. */}
      {!pending && turn.tools?.length && editCards.length
        ? (() => {
            const editedFiles = Array.from(
              new Set(
                editCards
                  .map((tool) => toolTargetFile(tool.name, tool.input))
                  .filter((path): path is string => Boolean(path)),
              ),
            );
            return (
              <div className="cave-edit-cards mt-3 space-y-2">
                {editedFiles.length > 1 ? (
                  <div className="cave-turn-changes flex items-center justify-between gap-3 rounded-md border border-[var(--border-hairline)] bg-[color-mix(in_oklch,var(--bg-raised)_78%,transparent)] px-3 py-1.5">
                    <span className="text-[length:var(--text-xs)] font-medium text-[var(--text-secondary)]">
                      {editedFiles.length} files changed
                    </span>
                    <button
                      type="button"
                      className="focus-ring rounded border border-[var(--border-strong)] px-2 py-0.5 text-[length:var(--text-2xs)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      aria-label={`Review all ${editedFiles.length} changed files in the Changes tab`}
                      onClick={() =>
                        window.dispatchEvent(
                          new CustomEvent("cave:open-file-diff", { detail: { path: editedFiles[0] } }),
                        )
                      }
                    >
                      Review all
                    </button>
                  </div>
                ) : null}
                {!timeline ? editCards.map((tool) => <ToolBlock key={tool.id} tool={tool} />) : null}
              </div>
            );
          })()
        : null}
      {/* Comment on substantial settled markdown artifacts. */}
      {!turn.pending && !turn.error && visible.trim().length > 80 ? (
        <ArtifactComments
          turnId={turn.id}
          familiarName={familiar.display_name}
          onRequest={(prompt) => onRequest?.(prompt)}
        />
      ) : null}
    </div>
  );

  // One author line per turn (#5954): the name, the time and the hover extras
  // ride the response's status row ("Cody · Completed in 3:01 · 09:30"), so
  // the bubble no longer repeats the author under a second header.
  const authorName = <span className="cave-linear-turn-name">{familiar.display_name}</span>;
  const authorMeta = (
    <>
      {recency ? (
        <time className="cave-linear-turn-recency" dateTime={turn.createdAt} title={exactTime}>
          {recency}
        </time>
      ) : null}
      <span className="cave-linear-turn-meta-extra reveal-on-hover">
        <span className="cave-linear-turn-crest" aria-hidden="true">
          <Icon name="ph:sparkle" width={13} height={13} />
        </span>
        {familiar.role ? (
          <span className="cave-linear-turn-badge">{familiar.role}</span>
        ) : null}
        <UsageText usage={turn.usage} costUsd={turn.costUsd} />
        {metaPeek ? (
          <span
            className="cave-turn-peek focus-ring"
            title={metaPeek}
            tabIndex={0}
            role="note"
            aria-label={`Turn details — ${metaPeek}`}
          >
            <Icon name="ph:info" width={11} aria-hidden />
          </span>
        ) : null}
      </span>
    </>
  );

  return (
    <UiBlockStateScope key={turn.id}>
    <div
      data-turn-id={turn.id}
      className={`cave-linear-turn cave-linear-turn--assistant${found ? " cave-turn-found" : ""}${foldFaded ? " cave-linear-turn--fold-faded" : ""}`}
    >
      <div className="cave-linear-turn-content text-[length:var(--text-md)] leading-relaxed text-[var(--text-primary)] group/turn reveal-scope">
        {/* Avatar (interactive) + right column */}
        <div className={`cave-linear-turn-avatar${expanded ? " is-selected" : ""}`} ref={avatarWrapRef}>
          <button
            ref={avatarBtnRef}
            type="button"
            className="cave-linear-turn-avatar-btn"
            aria-expanded={expanded}
            aria-controls={`familiar-card-${turn.id}`}
            aria-label={`Show ${familiar.display_name}'s details`}
            onClick={onToggleAvatar}
          >
            <FamiliarIcon familiar={familiar} size={expanded ? "xl" : "md"} />
          </button>
          {expanded ? (
            <FamiliarInlineCard
              familiar={familiar}
              cardId={`familiar-card-${turn.id}`}
              onClose={() => onToggleAvatar?.()}
            />
          ) : null}
        </div>
        <div className="cave-linear-turn-right">
          {/* Lean meta (cave-xsq.2): name + time (and transient live status /
              error retry) stay visible; the static identity/usage extras —
              crest, role, token usage, and the details peek — collapse into a
              trailing cluster that reveals on turn hover / keyboard focus
              (reveal-scope on the turn content above). Nothing is removed; the
              default view just reads "Name · 2h ago" like ChatGPT. Since #5954
              the response row carries this line (author · status · time), so
              this separate row renders only for the empty-success fallback,
              which has no response row. */}
          {showEmptySuccessfulFallback ? (
            <div className={`cave-linear-turn-meta${turn.pending ? " cave-linear-turn-meta--streaming" : ""}`}>
              {authorName}
              {turnStatus !== "complete" && !indicatorVisible && !turn.pending && (
                <span className={`cave-turn-status cave-turn-status--${turnStatus}`}>
                  {lifecycleLabel(turnStatus)}
                </span>
              )}
              {/* CHAT-D12-03: a failed turn must offer retry WITHOUT hover — the
                  bubble action row is hover-revealed (and absent entirely when
                  the turn died with no text), and the lastFailedSend banner only
                  covers transport errors. Same gated callback as Regenerate. */}
              {turn.error && onRegenerate ? (
                <button
                  type="button"
                  aria-label="Retry failed turn"
                  title="Retry"
                  onClick={onRegenerate}
                  className="cave-turn-retry"
                >
                  <Icon name="ph:arrow-clockwise" width={11} aria-hidden />
                  Retry
                </button>
              ) : null}
              {authorMeta}
            </div>
          ) : null}

          <div className="cave-linear-turn-body">
            {/* `cave-artifact-content` keeps artifact selection scoped to this
                turn while MessageBubble continues owning the exact source and
                every durable action (copy, reader, feedback, reply, retry). */}
            <div className="cave-artifact-content">
              <MessageBubble
                role="assistant"
                content={visible || (turn.pending ? "…" : "")}
                timestamp={turn.createdAt}
                showTimestamp={false}
                pending={turn.pending}
                hideCopyAction
                isError={Boolean(turn.error) || showEmptySuccessfulFallback}
                label={familiar.display_name}
                messageId={turn.id}
                feedbackContext={feedbackContext ?? { familiarId: familiar.id }}
                onRegenerate={turn.error ? undefined : onRegenerate}
                onReply={onReply}
                onOpenUrl={onOpenUrl}
                assistantBody={
                  showEmptySuccessfulFallback ? (
                    <>
                      {transcriptContent ?? reasoningContent}
                      {supplementaryContent}
                      {activityDetails}
                    </>
                  ) : (
                    <StreamingTurnResponse
                      turnId={turn.id}
                      familiarName={familiar.display_name}
                      author={{ name: authorName, meta: authorMeta }}
                      copyReveal="hover"
                      model={streamingModel}
                      density="full"
                      announceLifecycle={announceLifecycle}
                      startedAt={turn.createdAt}
                      durationMs={turn.durationMs}
                      onStop={pending ? () => handlersRef.current.cancelSend?.() : undefined}
                      canContinue={false}
                      onRetry={retryFromSkillRun ? undefined : retryResponse}
                      onCopyCompleted={
                        streamingModel.committedText
                          // coven:ui blocks copy as their readable lines (#6060).
                          ? () => copyText(projectUiBlocksToReadable(streamingModel.committedText, { streaming: pending }))
                          : undefined
                      }
                      proseContent={proseContent}
                      reasoningContent={reasoningContent}
                      transcriptContent={transcriptContent}
                      activityDetails={activityDetails}
                      supplementaryContent={supplementaryContent}
                    />
                  )
                }
                // The reader's "How this was made" footer reads the same
                // settled tool events the stream already renders.
                readerTools={settledTools}
                readerDurationMs={turn.durationMs}
                onAskAbout={onAskAbout}
                readerPrompt={readerPrompt}
                onRerunWith={onRerunWith}
                readerFamiliarId={familiar.id}
                branchNav={branchNav}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
    </UiBlockStateScope>
  );
}

function ReasoningBlock({ reasoning, durationMs, pending, label = "Reasoning summary", source, plainText, countWords = true }: { reasoning: string; durationMs?: number; pending: boolean; label?: string; source?: string; plainText?: boolean; countWords?: boolean }) {
  const wordCount = useMemo(
    () => reasoning.split(/\s+/).filter(Boolean).length,
    [reasoning],
  );
  return (
    <ChatReasoningDisclosure pending={pending} summary={<>
        <span className="inline-flex items-center gap-1.5">
          <Icon name="ph:brain" width={12} aria-hidden />
          {label}
        </span>
        {(typeof durationMs === "number" && durationMs > 0) || countWords ? (
          <span className="cave-tool-summary__meta">
            {typeof durationMs === "number" && durationMs > 0
              ? `Worked for ${fmtDuration(durationMs)}`
              : `${wordCount} ${wordCount === 1 ? "word" : "words"}`}
          </span>
        ) : null}
    </>}>
      <div className="cave-reasoning-body mt-2 border-t border-[var(--border-hairline)]/70 pt-2 text-[length:var(--text-sm)] leading-5 text-[var(--text-secondary)]">
        {source ? <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">{source}</p> : null}
        {plainText ? <p className="whitespace-pre-wrap break-words">{reasoning}</p> : <RichText text={reasoning} />}
      </div>
    </ChatReasoningDisclosure>
  );
}

/** The step to surface as "what's happening now": the most recent running
 *  event, else the last event. Shared by ProgressGroup and RunActivityStrip. */
function currentProgress(progress: ProgressEvent[]): ProgressEvent | undefined {
  return (
    [...progress].reverse().find((event) => event.status === "running") ??
    progress[progress.length - 1]
  );
}

/** Activity is already behind the turn or run-strip disclosure. Keep this
 * inner timeline flat; individual diagnostics open only when requested. */
function ProgressGroup({ progress, pending }: {
  progress: ProgressEvent[];
  pending: boolean;
}) {
  const settled = progress.filter((event) => event.status !== "running").length;
  const total = progress.length;
  const current = currentProgress(progress);
  const errors = progress.some((event) => event.status === "error");
  const notices = progress.filter((event) => event.status === "notice").length;
  const percent = total > 0 ? Math.round((settled / total) * 100) : 0;
  const label = errors ? "Activity needs attention" : pending ? "Activity in progress" : "Run activity";

  return (
    <section className="cave-progress-group" aria-label={label} data-pending={pending || undefined}>
      <div className="cave-progress-head">
        <span className="cave-progress-heading">{label}</span>
        <span className="cave-progress-count">{settled} of {total} settled</span>
      </div>
      {pending && current?.status === "running" ? <p className="cave-progress-current">{current.label}</p> : null}
      {notices > 0 ? <p className="cave-progress-notices">{notices} {notices === 1 ? "notice" : "notices"} recorded</p> : null}
      {pending ? (
        <span className="cave-progress-bar" aria-hidden>
          <span className="cave-progress-bar__fill" style={{ width: `${percent}%` }} />
        </span>
      ) : null}
      <ol className="cave-progress-list" role="list">
        {progress.map((event) => <ProgressRow key={event.id} event={event} pending={pending} />)}
      </ol>
    </section>
  );
}

function ProgressRow({ event, pending }: { event: ProgressEvent; pending: boolean }) {
  const statusIcon = event.status === "error" ? "ph:warning-circle"
    : event.status === "notice" ? "ph:info"
    : event.status === "done" ? "ph:check-circle" : "ph:circle-dashed";
  const statusLabel = event.status === "error" ? "Error"
    : event.status === "notice" ? "Notice"
    : event.status === "done" ? "Complete" : pending ? "Running" : "Unfinished";
  // Older runtime diagnostics use their whole explanation as the label. Keep
  // that evidence intact and reachable, while giving the row a useful title.
  const compatibilityNotice = event.status === "notice" && /compatibility/.test(event.id);
  const longLabel = event.label.length > 120 || event.label.includes("\n");
  const label = compatibilityNotice ? "Runtime compatibility notice"
    : longLabel ? `${statusLabel} details` : event.label;
  const detail = label !== event.label
    ? [event.label, event.detail].filter(Boolean).join("\n\n") : event.detail;
  const row = (
    <>
      <Icon name={statusIcon} width={14} aria-hidden />
      <span className="cave-progress-label"><span className="sr-only">{statusLabel}: </span>{label}</span>
      <span className="cave-progress-meta"><DurationText durationMs={event.durationMs} /></span>
    </>
  );
  const rowClass = `cave-progress-row cave-progress-row--${event.status}`;
  return (
    <li className="cave-progress-step" data-running={pending && event.status === "running" || undefined}>
      {detail ? (
        <DisclosurePanel className="cave-progress-disclosure" triggerProps={{ className: rowClass }} summary={row}>
          <div className="cave-progress-detail">{detail}</div>
        </DisclosurePanel>
      ) : <div className={rowClass}>{row}</div>}
    </li>
  );
}

/** The outer disclosure's accessible name: the same compact summary sighted
 *  readers get, plus the running/error counts that otherwise live only in a
 *  tinted (color-only) chip — so a screen reader hears "3 running" and
 *  "1 error" exactly like the eye sees them. */
function toolGroupAriaLabel(summary: string, running: number, errors: number, requested = 0, unknown = 0, rejected = 0, cancelled = 0): string {
  return [
    summary ? `Tool activity: ${summary}` : "",
    requested ? `${requested} requested` : "",
    unknown ? `${unknown} outcome unknown` : "",
    rejected ? `${rejected} rejected` : "",
    cancelled ? `${cancelled} cancelled` : "",
    running ? `${running} running` : "",
    errors ? `${errors} ${errors === 1 ? "error" : "errors"}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

function ToolGroup({ tools }: { tools: ToolEvent[] }) {
  // Chat-revamp 1b, compacted: agent work collapses to ONE quiet bordered
  // line — a call count plus the categories it touched ("6 calls · read,
  // shell") — expandable to the full per-tool detail. aria-expanded mirrors
  // the group disclosure state for assistive technology that reads button
  // semantics.
  // The per-tool rows mount on the group's first open (#5572): a collapsed
  // group otherwise builds every tool card of the turn up front.
  const [open, setOpen] = useState(false);
  const [runsMounted, setRunsMounted] = useState(false);
  const { running, error: errors, requested, unknown, rejected, cancelled } = toolStatusCounts(tools.map((tool) => tool.status));
  // The turn's own compact activity summary — count + distinct categories,
  // e.g. "6 calls · read, shell". Running/error calls keep their own tinted
  // counters beside it, so trouble never reads as neutral mono.
  const summary = toolActivitySummary(tools);
  // The capabilities this turn actually reached for, as the design's SKILLS
  // eyebrow above the card. Absent when the turn used none — this surface
  // never shows a label with nothing under it.
  const skills = useMemo(() => turnSkills(tools), [tools]);

  return (
    <>
      {skills.length > 0 ? (
        <div className="cave-tool-skills" role="group" aria-label="Skills and capabilities used">
          <span className="cave-tool-skills__label">Skills</span>
          {skills.map((skill) => (
            <span
              key={skill.id}
              className="cave-tool-skills__chip"
              data-source={skill.source}
              title={
                skill.source === "mcp"
                  ? `${skill.name} — MCP server, ${skill.calls} ${skill.calls === 1 ? "call" : "calls"} this turn`
                  : `${skill.name} — skill, ${skill.calls} ${skill.calls === 1 ? "call" : "calls"} this turn`
              }
            >
              <Icon
                name={skill.source === "mcp" ? "ph:plug" : "ph:flask"}
                width={11}
                className="cave-tool-skills__icon"
                aria-hidden
              />
              {skill.name}
              <span className="cave-tool-skills__count">
                {skill.calls} {skill.calls === 1 ? "call" : "calls"}
              </span>
            </span>
          ))}
        </div>
      ) : null}
      <DisclosurePanel className="cave-tool-group cave-work-line mt-3" data-default-collapsed="true"
        open={open} onOpenChange={next => { setOpen(next); if (next) setRunsMounted(true); }}
        triggerProps={{ className: "cave-tool-summary", "aria-label": toolGroupAriaLabel(summary, running, errors, requested, unknown, rejected, cancelled) }}
        summary={<>
          <Icon name="ph:wrench" width={12} className="cave-tool-icon shrink-0" aria-hidden />
          <span className="cave-work-line__label">{summary}</span>
          <span className="cave-tool-summary__meta cave-work-line__status">
            {requested ? <span className="cave-tool-count">{requested} requested</span> : null}
            {unknown ? <span className="cave-tool-count">{unknown} outcome unknown</span> : null}
            {rejected ? <span className="cave-tool-count">{rejected} rejected</span> : null}
            {running ? <span className="cave-tool-count cave-tool-count--running">{running} running</span> : null}
            {errors ? <span className="cave-tool-count cave-tool-count--error">{errors} {errors === 1 ? "error" : "errors"}</span> : null}
            {cancelled ? <span className="cave-tool-count">{cancelled} cancelled</span> : null}
          </span>
        </>}>
        {runsMounted ? (
          <div className="mt-2 space-y-2 border-t border-[var(--border-hairline)]/70 pt-2">
            <ToolRuns tools={tools} />
          </div>
        ) : null}
      </DisclosurePanel>
    </>
  );
}

function ToolRuns({ tools }: { tools: ToolEvent[] }) {
  // Chat.dc.html 2a ④: a real agent fires a block of calls, writes some prose,
  // then fires again. Each block gets its own tinted band so a 30-step turn
  // reads as four moves instead of one wall. Bands earn their place only when
  // they chunk something: one block (including every transcript persisted
  // before textOffset existed) needs no header, and a turn whose every call
  // stands alone already reads one-move-per-row — a band over each would
  // repeat the row beneath it.
  const batches = toolBatches(tools);
  const bandedBatches =
    batches.length > 1 && batches.some((batch) => batch.toolIds.length > 1) ? batches : [];
  const headerByToolId = new Map(bandedBatches.map((batch) => [batch.headToolId, batch]));
  return groupConsecutiveTools(tools).map((run) => {
    // Stable for the run's lifetime: the first tool ID is unique and does not
    // change as adjacent repeats append further calls to the same run.
    const key = run.tools[0]!.id;
    const header = headerByToolId.get(run.tools[0]!.id);
    // File-mutation cards carry review/undo affordances. Keeping each one
    // standalone means a repeated edit never hides an actionable change.
    const containsEdit = run.tools.some((tool) => toolInputAsDiff(tool.name, tool.input) != null);
    const body = containsEdit
      ? run.tools.map((tool) => <ToolBlock key={tool.id} tool={tool} />)
      : <ToolRunGroup name={run.name} tools={run.tools} />;
    return (
      <Fragment key={key}>
        {header ? <ToolBatchHeader batch={header} /> : null}
        {body}
      </Fragment>
    );
  });
}

/** The band above a batch of calls (Chat.dc.html 2a ④): which move this is,
 *  what ran, how it ran, and how long it took — tinted by the block's dominant
 *  tool category, the same palette the rows beneath it use. */
function ToolBatchHeader({ batch }: { batch: ToolBatch }) {
  const duration = formatBatchDuration(batch.durationMs);
  return (
    <div className="cave-tool-batch" data-tool-category={batch.category}>
      <span className="cave-tool-batch__dot" aria-hidden />
      <span className="cave-tool-batch__index">batch {batch.index}</span>
      <span className="cave-tool-batch__label" title={batch.label}>
        {batch.label}
      </span>
      <span className="cave-tool-batch__mode">{batch.mode}</span>
      <span className="cave-tool-batch__duration">{duration}</span>
    </div>
  );
}

function ToolRunGroup({ name, tools }: { name: string; tools: ToolEvent[] }) {
  // The shell exists for the first call, but is visually inert until a second
  // adjacent call arrives. That stable parent/list keeps the first ToolBlock's
  // DOM, focus, and local disclosure state intact across the one→two transition.
  const repeated = tools.length > 1;
  const visual = toolVisual(name);
  const displayName = name.trim() || "Tool";
  const { running, error: errors, requested, unknown, rejected, cancelled } = toolStatusCounts(tools.map((tool) => tool.status));

  return (
    <ChatToolRunDisclosure
      repeated={repeated}
      statuses={tools.map((tool) => tool.status)}
      category={visual.category}
      ariaLabel={`${displayName}, ${tools.length} ${tools.length === 1 ? "call" : "calls"}${running ? `, ${running} running` : ""}${requested ? `, ${requested} requested` : ""}${unknown ? `, ${unknown} outcome unknown` : ""}${rejected ? `, ${rejected} rejected` : ""}${cancelled ? `, ${cancelled} cancelled` : ""}${errors ? `, ${errors} ${errors === 1 ? "error" : "errors"}` : ""}`}
      summary={
        <>
          <Icon name={visual.icon} width={12} className="cave-tool-icon shrink-0" aria-hidden />
          <span className="cave-tool-run__name">{displayName}</span>
          <span className="cave-tool-count">×{tools.length}</span>
          <span className="cave-tool-summary__meta cave-tool-run__status">
            {requested ? <span className="cave-tool-count">{requested} requested</span> : null}
            {unknown ? <span className="cave-tool-count">{unknown} outcome unknown</span> : null}
            {rejected ? <span className="cave-tool-count">{rejected} rejected</span> : null}
            {running ? <span className="cave-tool-count cave-tool-count--running">{running} running</span> : null}
            {errors ? <span className="cave-tool-count cave-tool-count--error">{errors} {errors === 1 ? "error" : "errors"}</span> : null}
            {cancelled ? <span className="cave-tool-count">{cancelled} cancelled</span> : null}
          </span>
        </>
      }
    >
      {tools.map((tool) => <ToolBlock key={tool.id} tool={tool} />)}
    </ChatToolRunDisclosure>
  );
}

// The active session's project root, provided by ChatView so the inline edit
// card can convert an absolute target path into the repo-relative path that the
// `/api/changes` revert endpoint requires — without prop-threading through the
// five ToolBlock/ToolGroup render sites.
const ToolProjectRootContext = createContext<string | null>(null);

// Review + Undo actions for the Codex-style inline edit card. Review adapts to
// where the edit can actually be reviewed: a file under the session's project
// root jumps to its diff in the code rail's Changes panel (cumulative diff +
// checkpoint/undo tools); anything else — familiar-workspace docs, repo-less
// sessions, relative paths — opens an in-chat modal with this edit's diff, so
// the button never lands on an empty Changes list or silently does nothing.
// Undo reverts the edited file to its last committed state via `/api/changes`
// (which auto-snapshots the tree to a checkpoint first, so the revert is
// itself recoverable). Undo requires a two-step arm→confirm to avoid an
// accidental one-click revert, and is only offered when the target resolves to
// a repo-relative path under the project root.
function EditCardActions({
  targetFile,
  diff,
  displayPath,
}: {
  targetFile: string | null;
  diff: string;
  displayPath: string;
}) {
  const projectRoot = useContext(ToolProjectRootContext);
  const relPath =
    projectRoot && targetFile && targetFile.startsWith(projectRoot)
      ? targetFile.slice(projectRoot.length).replace(/^\/+/, "")
      : null;
  const [state, setState] = useState<"idle" | "armed" | "reverting" | "reverted" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const base = displayPath.split("/").pop() || displayPath;

  const review = () => {
    if (relPath && targetFile) {
      window.dispatchEvent(new CustomEvent("cave:open-file-diff", { detail: { path: targetFile } }));
    } else {
      setReviewOpen(true);
    }
  };

  const doUndo = async () => {
    if (!projectRoot || !relPath) return;
    setState("reverting");
    setErr(null);
    try {
      const res = await fetch("/api/changes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectRoot, path: relPath, confirmUntracked: true }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) throw new Error(json?.error || `revert failed (${res.status})`);
      setState("reverted");
      window.dispatchEvent(new CustomEvent("cave:changes-refresh"));
    } catch (e) {
      setErr((e as Error)?.message ?? "revert failed");
      setState("error");
    }
  };

  return (
    <span className="cave-edit-card__actions" onClick={(e) => e.stopPropagation()}>
      {err ? <span className="cave-edit-card__error" title={err}>{err}</span> : null}
      <button
        type="button"
        className="cave-edit-card__review focus-ring"
        onClick={review}
        title={
          relPath
            ? "Review this file's pending diff in the Changes panel"
            : "Review this edit's diff"
        }
      >
        Review
      </button>
      <Modal
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        breadcrumb={["Review", base]}
        wide
      >
        <div className="cave-review-modal">
          <p className="cave-review-modal__path" title={displayPath}>
            {displayPath}
          </p>
          <SyntaxBlock text={diff} lang="diff" />
        </div>
      </Modal>
      {relPath ? (
        state === "reverted" ? (
          <span className="cave-edit-card__reverted">Reverted</span>
        ) : state === "reverting" ? (
          <button type="button" className="cave-edit-card__undo focus-ring" disabled>
            Undoing…
          </button>
        ) : state === "armed" ? (
          <>
            <button type="button" className="cave-edit-card__undo focus-ring" onClick={() => setState("idle")}>
              Cancel
            </button>
            <button type="button" className="cave-edit-card__undo cave-edit-card__undo--confirm focus-ring" onClick={doUndo}>
              Confirm undo
            </button>
          </>
        ) : (
          <button
            type="button"
            className="cave-edit-card__undo focus-ring"
            onClick={() => setState("armed")}
            title="Revert this file to its last committed state (a checkpoint is saved first)"
          >
            Undo
          </button>
        )
      ) : null}
    </span>
  );
}

function ToolBlock({ tool }: { tool: ToolEvent }) {
  // The file chip's click opens the code rail, which needs a project root —
  // without one the rail never shows, so the chip renders as plain text
  // instead of a dead button (the edit card's Review has its own modal
  // fallback and stays clickable regardless).
  const railRoot = useContext(ToolProjectRootContext);
  const argSummary = toolArgSummary(tool.name, tool.input);
  // CHAT-D8-02: Edit/Write/MultiEdit/NotebookEdit inputs render as a
  // structured before/after diff instead of the raw JSON payload; null for
  // every other tool (or unparseable input) falls back to the plain block.
  const inputDiff = toolInputAsDiff(tool.name, tool.input);
  const targetPath = toolTargetPath(tool.name, tool.input);
  // Click-to-open: a file tool's target opens in the Code workspace preview.
  // Dispatched as an event; the comux pane (Code/Terminal) handles it, and the
  // workspace switches to Code mode first when neither is showing.
  const targetFile = toolTargetFile(tool.name, tool.input);
  // An edit tool (Edit/Write/MultiEdit/NotebookEdit — the ones with a structured
  // input diff) jumps to its file's DIFF in the Changes review; other file tools
  // open the file preview. The comux pane handles both events.
  const isEditTool = inputDiff != null;
  const openTargetFile = (e: ReactMouseEvent) => {
    if (!targetFile) return;
    e.preventDefault();
    e.stopPropagation();
    window.dispatchEvent(
      new CustomEvent(isEditTool ? "cave:open-file-diff" : "cave:open-project-file", {
        detail: { path: targetFile },
      }),
    );
  };
  const visual = toolVisual(tool.name);
  // A card's body (highlighted input, output and diff) mounts on first open,
  // not with the transcript (#5572): every SyntaxBlock detects a language and
  // highlights on mount, and a long thread holds thousands of collapsed tool
  // cards. The native toggle event also fires for programmatic opens, and the
  // body stays mounted once opened so a re-open doesn't highlight again.
  const [bodyMounted, setBodyMounted] = useState(false);
  const [outputOpen, setOutputOpen] = useState(false);
  const mountBodyOnOpen = (open: boolean) => {
    setOutputOpen(open);
    if (open) setBodyMounted(true);
  };
  const outputOmitted = tool.output === undefined && (tool.outputChars ?? 0) > 0;
  const fetchedOutput = useToolOutput(tool, outputOpen && outputOmitted);
  const output = tool.output ?? (fetchedOutput.status === "ready" ? fetchedOutput.text : undefined);
  const activity = normalizeToolActivity(tool.activity, tool.id, tool.status);
  const provenance = (
    <div className="cave-tool-io mt-2">
      <div className="cave-tool-io-label">Observation</div>
      <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
        {activity ? `${activity.source === "hook-report" ? "Hook report" : activity.source === "application" ? "Cave observation" : "Runtime report"} · ${activity.producer.harness}${activity.producer.version ? ` ${activity.producer.version}` : " · version unavailable"}` : "Source unavailable for this observation."}
      </p>
      <p className="text-[length:var(--text-xs)] text-[var(--text-muted)]">Approval and change confirmation unavailable.</p>
    </div>
  );
  const omittedOutputState = outputOpen && output === undefined && outputOmitted ? (
    <div className="cave-tool-io mt-2">
      <div className="cave-tool-io-label">Output</div>
      {fetchedOutput.status === "error" ? (
        <p role="alert" className="text-[length:var(--text-xs)] text-[var(--text-muted)]">
          {tool.outputSessionId ? <>Couldn&apos;t load this output.{" "}
            <CovenButton variant="link" density="compact" onClick={fetchedOutput.retry}>
              Retry
            </CovenButton>
          </> : "Reload this chat to load its saved output."}
        </p>
      ) : (
        <p role="status" className="text-[length:var(--text-xs)] text-[var(--text-muted)]">Loading output…</p>
      )}
    </div>
  ) : null;
  // Codex-style inline edit card: a mutation tool (Edit/Write/MultiEdit/
  // NotebookEdit, i.e. `isEditTool`) stays visible in the transcript as a
  // compact details summary, and expands to the structured code diff. Review
  // opens the comux diff when the input carries an absolute target path.
  if (isEditTool) {
    const stat = diffStat(inputDiff ?? "");
    const displayPath = targetPath ?? (argSummary || tool.name);
    const base = displayPath.split("/").pop() || displayPath;
    return (
      <DisclosurePanel className="cave-tool-block cave-edit-card" data-default-collapsed="true" data-tool-category={visual.category} onOpenChange={mountBodyOnOpen}
        actions={<EditCardActions targetFile={targetFile} diff={inputDiff ?? ""} displayPath={displayPath} />}
        triggerProps={{ className: "cave-edit-card__summary" }} summary={<>
          <Icon name="ph:pencil-simple" width={16} className="cave-edit-card__icon" aria-hidden />
          <span className="cave-edit-card__body">
            <span className="cave-edit-card__title">Edit {base}</span>
            <span className="cave-edit-card__stat">
              <span className="cave-edit-card__ins">+{stat.insertions}</span>{" "}
              <span className="cave-edit-card__del">−{stat.deletions}</span>
            </span>
          </span>
          <span className="cave-tool-status" data-status={toolStatusTone(tool.status)}>
            {toolStatusLabel(tool.status)}
          </span>
          <DurationText durationMs={tool.durationMs} />
        </>}>
        {bodyMounted ? (
          <>
            {provenance}
            <div className="cave-tool-io mt-2">
              <div className="cave-tool-io-label">Code changes</div>
              <SyntaxBlock text={inputDiff} lang="diff" />
            </div>
            {output !== undefined ? (
              <div className="cave-tool-io mt-2">
                <div className="cave-tool-io-label">Output</div>
                {output ? <SyntaxBlock text={prettyToolOutput(output)} /> : <p>No output was saved.</p>}
              </div>
            ) : omittedOutputState}
          </>
        ) : null}
      </DisclosurePanel>
    );
  }
  return (
    <DisclosurePanel className="cave-tool-block" data-default-collapsed="true" data-tool-category={visual.category} onOpenChange={mountBodyOnOpen}
      actions={argSummary && targetFile && railRoot ? (
        <button
              type="button"
              onClick={openTargetFile}
              title={isEditTool ? `View diff for ${targetFile}` : `Open ${targetFile} in the Code workspace`}
              className="group/openfile inline-flex min-w-0 max-w-[18rem] items-center gap-1 truncate font-mono text-[var(--text-muted)] hover:text-[var(--accent-presence,var(--text-secondary))] hover:underline"
            >
              <span className="truncate">· {argSummary}</span>
              <Icon name={isEditTool ? "ph:git-diff" : "ph:arrow-square-out"} width={10} className="shrink-0 opacity-0 transition-opacity group-hover/openfile:opacity-100" aria-hidden />
            </button>
      ) : null}
      triggerProps={{ className: "cave-tool-summary cave-tool-block__summary" }} summary={<>
        <Icon name={visual.icon} width={12} className="cave-tool-icon shrink-0" aria-hidden />
        <span className="cave-tool-name min-w-0 truncate font-mono">{tool.name}</span>
        {argSummary && !(targetFile && railRoot) ? <span className="min-w-0 truncate">· {argSummary}</span> : null}
        <span className="cave-tool-summary__meta">
          <span className="cave-tool-status" data-status={toolStatusTone(tool.status)}>
            {toolStatusLabel(tool.status)}
          </span>
          <DurationText durationMs={tool.durationMs} />
        </span>
      </>}>
      {bodyMounted ? provenance : null}
      {bodyMounted && tool.input ? (
        <div className="cave-tool-io mt-2">
          <div className="cave-tool-io-label">Input</div>
          {inputDiff ? (
            <SyntaxBlock text={inputDiff} lang="diff" />
          ) : (
            <ToolInputView input={tool.input} />
          )}
        </div>
      ) : null}
      {bodyMounted && output !== undefined ? (
        <div className="cave-tool-io mt-2">
          <div className="cave-tool-io-label">Output</div>
          {output ? <SyntaxBlock text={prettyToolOutput(output)} /> : <p>No output was saved.</p>}
        </div>
      ) : bodyMounted ? omittedOutputState : null}
    </DisclosurePanel>
  );
}

/**
 * Readable tool input: a labelled field list (`File: …`, `Find: …`) derived
 * from the JSON payload, with the raw JSON one toggle away for auditing. Falls
 * back to the raw SyntaxBlock when the payload is not a JSON object (bare
 * command lines, arrays, truncated blobs).
 */
function ToolInputView({ input }: { input: string }) {
  const fields = useMemo(() => toolReadableFields(input), [input]);
  const [showRaw, setShowRaw] = useState(false);
  if (!fields) return <SyntaxBlock text={input} />;
  return (
    <div className="cave-tool-input">
      {showRaw ? <SyntaxBlock text={input} /> : <ToolFieldList fields={fields} />}
      <button
        type="button"
        className="cave-tool-raw-toggle focus-ring"
        aria-pressed={showRaw}
        onClick={() => setShowRaw((v) => !v)}
      >
        <Icon name={showRaw ? "ph:list-bullets" : "ph:code"} width={11} aria-hidden />
        {showRaw ? "Readable" : "Raw JSON"}
      </button>
    </div>
  );
}

function ToolFieldList({ fields }: { fields: ReadableField[] }) {
  return (
    <dl className="cave-tool-fields">
      {fields.map((field) => (
        <div
          key={field.key}
          className="cave-tool-field"
          data-kind={field.kind}
          data-multiline={field.multiline ? "true" : undefined}
        >
          <dt className="cave-tool-field-label">{field.label}</dt>
          <dd className="cave-tool-field-value">
            {field.multiline ? (
              <SyntaxBlock text={field.value} lang={field.kind === "json" ? "json" : undefined} />
            ) : (
              <span className="cave-tool-field-inline">{field.value}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

type TurnRowProps = Parameters<typeof TurnRowImpl>[0];

/**
 * Memo comparator for {@link TurnRow}. Callback props are recreated on every
 * parent render (e.g. `onRegenerate={regenerateFor(t)}`), so comparing them by
 * identity would defeat memoization entirely. Instead we compare the stable
 * data (`turn` ref, familiar, the booleans) and the *presence* of each action —
 * the Edit / Regenerate / Reply buttons appear and disappear based on whether
 * the callback is defined (e.g. Regenerate hides while busy), and that flip is
 * what a row must re-render for. Returns true to skip the re-render.
 */
function areTurnRowPropsEqual(prev: TurnRowProps, next: TurnRowProps): boolean {
  return (
    prev.turn === next.turn &&
    prev.familiar === next.familiar &&
    prev.announceLifecycle === next.announceLifecycle &&
    prev.showTimestamp === next.showTimestamp &&
    prev.found === next.found &&
    prev.foldFaded === next.foldFaded &&
    prev.expanded === next.expanded &&
    prev.handlersRef === next.handlersRef &&
    Boolean(prev.onEdit) === Boolean(next.onEdit) &&
    Boolean(prev.onRegenerate) === Boolean(next.onRegenerate) &&
    Boolean(prev.onReply) === Boolean(next.onReply) &&
    Boolean(prev.onRequest) === Boolean(next.onRequest) &&
    prev.approvalDisabledReason === next.approvalDisabledReason &&
    // Branch nav: compare by index+total (the displayed position changes when
    // branches are added); skip closure identity — callbacks are recreated on
    // every parent render and would defeat memoization.
    prev.branchNav?.index === next.branchNav?.index &&
    prev.branchNav?.total === next.branchNav?.total &&
    prev.autoApprovalPending === next.autoApprovalPending &&
    // Feedback stamp: compare by value — the memoized context object gets a
    // fresh identity when the model/runtime actually changes.
    prev.feedbackContext?.familiarId === next.feedbackContext?.familiarId &&
    prev.feedbackContext?.model === next.feedbackContext?.model &&
    prev.feedbackContext?.runtime === next.feedbackContext?.runtime &&
    prev.feedbackContext?.sessionId === next.feedbackContext?.sessionId
  );
}

const TurnRow = memo(TurnRowImpl, areTurnRowPropsEqual);


/**
 * Run-activity summary on the chat title row (#5953). Surfaces what the agent
 * is doing *now* — the running tool (with its arg summary) or current
 * plan/todo step, plus running/done/issue counts — and, unlike the inline
 * per-turn ProgressGroup (hidden after settle, CHAT-D13-01), keeps a compact,
 * dismissible "last run" summary after the turn settles. It used to be its own
 * band above the transcript; it is now a chip whose details (the full running
 * tool, any unverified runtime identity, the ProgressGroup and tool list) open
 * in an anchored popover. Reads live turn data directly, so it works for both
 * segmented and legacy turns.
 */
function RunActivityStrip({
  activeTurn,
  lastTurn,
  identityGaps = [],
}: {
  activeTurn: Turn | undefined;
  lastTurn: Turn | undefined;
  /** What the last run's runtime did not report about itself (#5953). */
  identityGaps?: string[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelId = useId();
  const live = !!activeTurn;
  const turn = activeTurn ?? lastTurn;
  if (!turn) return null;
  if (!live && dismissedId === turn.id) return null;

  const tools = turn.tools ?? [];
  const progress = turn.progress ?? [];
  if (tools.length === 0 && progress.length === 0) return null;

  const toolCounts = toolStatusCounts(tools.map((t) => t.status));
  const runningTool = [...tools].reverse().find((t) => toolStatusCounts([t.status]).running);
  const runningToolDetail = live && runningTool ? toolArgDetail(runningTool.name, runningTool.input) : "";
  const step = currentProgress(progress);
  const running = toolCounts.running + progress.filter((p) => p.status === "running").length;
  const issues = toolCounts.error + progress.filter((p) => p.status === "error").length;
  const { requested, unknown, rejected, cancelled } = toolCounts;
  const notices = progress.filter((p) => p.status === "notice").length;
  const done = toolCounts.ok + progress.filter((p) => p.status === "done").length;

  let headline: string;
  if (live && runningTool) {
    const arg = toolArgSummary(runningTool.name, runningTool.input);
    headline = arg ? `${runningTool.name} · ${arg}` : runningTool.name;
  } else if (live) {
    headline = step?.label ?? "Working…";
  } else {
    headline = issues ? "Last run needs attention" : "Last run";
  }

  const tint = live ? "is-live" : issues ? "is-issue" : notices || unknown || rejected || cancelled ? "is-notice" : "is-ok";
  return (
    <div className={`cave-run-activity ${tint}`}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="cave-run-activity__trigger focus-ring"
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-haspopup="dialog"
        aria-label={live ? "Agent activity" : "Last run summary"}
        aria-describedby={`${live || issues ? `${panelId}-headline ` : ""}${panelId}-counts`}
        title={live && runningTool && runningToolDetail ? `${runningTool.name}(${runningToolDetail})` : headline}
      >
        <Icon
          name={live ? "ph:circle-dashed" : issues ? "ph:warning-circle" : notices || unknown || rejected || cancelled ? "ph:info" : "ph:check-circle"}
          width={13}
          className="cave-run-activity__icon"
          aria-hidden
        />
        {/* A clean settled run is just its icon and counts on the title row;
            the trigger's name and tooltip still say "Last run". */}
        {live || issues ? <span id={`${panelId}-headline`} className="cave-run-activity__headline">{headline}</span> : null}
        <span id={`${panelId}-counts`} className="cave-run-activity__counts">
          {requested ? <span className="cave-tool-count">{requested} requested</span> : null}
          {unknown ? <span className="cave-tool-count">{unknown} outcome unknown</span> : null}
          {rejected ? <span className="cave-tool-count">{rejected} rejected</span> : null}
          {cancelled ? <span className="cave-tool-count">{cancelled} cancelled</span> : null}
          {running ? <span className="cave-tool-count cave-tool-count--running">{running} running</span> : null}
          {notices ? <span className="cave-tool-count cave-tool-count--notice">{notices} {notices === 1 ? "notice" : "notices"}</span> : null}
          {issues ? <span className="cave-tool-count cave-tool-count--error">{issues} {issues === 1 ? "issue" : "issues"}</span> : null}
          {done ? <span className="cave-tool-count">{done} done</span> : null}
        </span>
        <Icon name={expanded ? "ph:caret-up" : "ph:caret-down"} width={11} className="cave-run-activity__caret" aria-hidden />
      </button>
      {!live ? (
        <button
          type="button"
          onClick={() => setDismissedId(turn.id)}
          className="cave-run-activity__dismiss focus-ring"
          aria-label="Dismiss last run summary"
        >
          <Icon name="ph:x" width={11} aria-hidden />
        </button>
      ) : null}
      <Popover
        open={expanded}
        onOpenChange={setExpanded}
        anchorRef={triggerRef}
        placement="bottom-end"
        minWidth={360}
        className="cave-run-activity-popover"
        ariaLabel={live ? "Agent activity" : "Last run details"}
      >
        <PopoverBody>
          <div id={panelId} className="cave-run-activity-panel">
            {live && runningTool && runningToolDetail ? (
              <div className="cave-run-activity-context" title={`${runningTool.name}(${runningToolDetail})`}>
                <span className="cave-run-activity-context__tool">{runningTool.name}</span>({runningToolDetail})
              </div>
            ) : null}
            {!live && identityGaps.length ? (
              <div className="cave-run-activity-identity">Runtime unverified: {identityGaps.join(" · ")}</div>
            ) : null}
            {progress.length ? <ProgressGroup progress={progress} pending={live} /> : null}
            {tools.length ? <ToolGroup tools={tools} /> : null}
          </div>
        </PopoverBody>
      </Popover>
    </div>
  );
}
