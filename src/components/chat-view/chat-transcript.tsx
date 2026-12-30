"use client";

import { Fragment, memo, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { Familiar } from "@/lib/types";
import type { FeedbackContext } from "@/lib/message-feedback";
import type { ToolEvent, Turn } from "@/lib/chat-turn-state";
import type { TranscriptGroup } from "@/lib/chat-transcript-groups";
import type { AutoMissionRecord } from "@/lib/auto-mission-state";
import { isAutoApprovalPending } from "@/lib/auto-mission-approval";
import { researchRunBootstrapSnapshot } from "@/lib/research-run-surface";
import { ResearchRunInlineCard } from "@/components/research-run-surface";
import {
  MessageBubble,
  ProgressiveMarkdownBlock,
  type MessageBubbleSegment,
} from "@/components/message-bubble";
import { ToolBlock, ToolGroup, ToolRuns } from "../chat-view-tool-blocks";
import { normalizeReasoningBlocks } from "@/lib/chat-reasoning-blocks";
import { ReplyAttribution } from "@/components/reply-attribution";
import { hasCheckableAuthor } from "@/lib/reply-authorship";
import { ResponseRunDetails } from "@/components/response-run-details";
import { sliceFlowOpsBlocks } from "@/lib/flow/flow-ops-blocks";
import { segmentTurn } from "@/lib/turn-segments";
import { chatTranscriptWindow } from "@/lib/chat-transcript-window";
import { CHAT_TURN_GAP_MIN_MS, chatTurnGapLabel } from "@/lib/chat-turn-gap";
import {
  chatFoldAriaLabel,
  chatFoldFadedGroupIndexes,
  chatFoldLabel,
  chatTranscriptFold,
} from "@/lib/chat-transcript-fold";
import { Icon } from "@/lib/icon";
import { canContinueStoppedReply } from "@/lib/chat-stopped-reply";
import { savedSignInNotice } from "@/lib/harness-failure";
import { FamiliarIcon } from "@/components/familiar-icon";
import { StreamingTurnResponse } from "@/components/streaming-turn-response";
import { FamiliarInlineCard } from "@/components/familiar-inline-card";
import { Button } from "@/components/ui/button";
import { ThinkingIndicator } from "@/components/ui/thinking-indicator";
import { UserChatAvatar } from "@/components/user-chat-avatar";
import { useUserProfile, userDisplayName } from "@/lib/user-profile";
import { formatChatRecency, formatTimestamp, useDateTimePrefs } from "@/lib/datetime-format";
import type { ApproveSubmissionResult } from "@/components/chat-approve-card";
import { protectApproveMarkers } from "@/lib/approve-blocks";
import { unfurlUserMessage, descriptorUrl } from "@/lib/github-blocks";
import { parseSkillInvocation } from "@/lib/skill-blocks";
import { extractChatRenderedText } from "@/lib/chat-rendered-text";
import { shouldUseEmptySuccessfulFallback } from "@/lib/chat-assistant-output";
import { verificationEvidenceFromTools } from "@/lib/chat-tool-verification";
import { createStreamingTurnViewModel } from "@/lib/streaming-turn-view-model";
import { useStreamingPresentationSource } from "@/lib/use-streaming-presentation-source";
import { copyText } from "@/lib/clipboard";
import { projectUiBlocksToReadable } from "@/lib/ui-block-readable";
import { GitHubCard } from "@/components/github-card";
import { UiBlockStateScope } from "@/components/chat-ui-block";
import { SkillStageCard } from "@/components/skill-stage-card";
import { SkillRunSummary } from "@/components/skill-run-activity";
import { AutoStatusCard } from "@/components/auto-status-card";
import { useOutsidePress } from "@/lib/use-outside-press";
import { ChatTurnTimeline } from "../chat-turn-timeline";
import { chatActivityTimeline } from "@/lib/chat-activity-timeline";
import { partitionStreamingMarkdown } from "@/lib/streaming-markdown-blocks";
import { SettlingMarkdownBlock, StreamingMarkdownBlocks } from "../streaming-markdown-blocks";
import { ToolCallerContext } from "@/components/chat-tool-card";
import { useHandoffDelivery } from "@/lib/handoff-delivery-context";
import { toolInputAsDiff, toolTargetFile } from "@/lib/tool-input-diff";
import {
  AttachmentList,
  InlineImageAttachments,
  InlineMediaAttachments,
  isInlineImageAttachment,
  isInlineMediaAttachment,
} from "../chat-attachment-cards";
import {
  APPROVAL_RELOAD_REQUIRED,
  USER_ATTACHMENT_ORIGIN,
  canRegenerateTurn,
  canRerunTurn,
  isTurnReplyable,
  lifecycleLabel,
  readerPromptForTurn,
  turnMetaPeekTitle,
} from "./chat-view-helpers";
import { UsageText } from "./chat-view-meta-line";
import { ProgressGroup, ReasoningBlock } from "./chat-view-activity";
import {
  splitSegmentsForApprove,
  splitSegmentsForArtifacts,
  splitSegmentsForFlowOps,
  splitSegmentsForGitHub,
  splitSegmentsForImages,
  splitSegmentsForPreviews,
  splitSegmentsForProposalReviews,
  splitSegmentsForSpecs,
} from "./chat-view-segment-splitters";
import { splitSegmentsForUiBlocks } from "@/components/chat-ui-block";

const RuntimeSignInNotice = dynamic(
  () => import("@/components/runtime-sign-in-notice").then((m) => m.RuntimeSignInNotice),
  { ssr: false },
);
// Workflow builder change cards (#6821) load only when a familiar's reply
// carries a coven:flow-ops block, so ordinary chats never pay for the parser,
// the node catalog, or the card's stylesheet.
const FlowOpsCard = dynamic(
  () => import("@/components/workflow-builder/flow-ops-card").then((m) => m.FlowOpsCard),
  { ssr: false, loading: () => <span className="sr-only" role="status">Loading workflow change…</span> },
);
const ArtifactComments = dynamic(
  () => import("@/components/artifact-comments").then((m) => m.ArtifactComments),
  { ssr: false },
);

// ── TurnRow ────────────────────────────────────────────────────────────────────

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
export type TranscriptHandlers = {
  siblingsFor: (turnId: string) => { siblings: Turn[]; index: number };
  switchBranch: (turnId: string, dir: -1 | 1) => Promise<void>;
  editTurnInComposer: (turn: Turn) => void;
  regenerateFor: (turn: Turn) => (() => void) | undefined;
  continueStoppedReply: (turnId: string) => void;
  replyFor: (turn: Turn) => (() => void) | undefined;
  askAboutFor: (turn: Turn) => ((quote: string) => void) | undefined;
  readerPromptFor: (turn: Turn) => { text: string; createdAt?: string } | undefined;
  rerunWithFor: (turn: Turn) => ((prompt: string) => void) | undefined;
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
export const TranscriptRows = memo(function TranscriptRows({
  groupedTurns,
  turnIndexMap,
  siblingIndex,
  allTurns,
  windowStart,
  foldOpen,
  onToggleFold,
  onPage,
  familiar,
  busy,
  failureCardShown,
  readOnly,
  saved,
  foundTurnId,
  feedbackContext,
  expandedAvatarTurnId,
  setExpandedAvatarTurnId,
  onOpenUrl,
  onOpenPreview,
  onSendApprovalAnswers,
  handlersRef,
  autoMission,
}: {
  groupedTurns: TranscriptGroup[];
  turnIndexMap: Map<string, number>;
  siblingIndex: Map<string, { siblings: Turn[]; index: number }>;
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
  /** The failure card above the message box is explaining the last reply. */
  failureCardShown: boolean;
  readOnly: boolean;
  /** The chat has a saved session to go on from. */
  saved: boolean;
  foundTurnId: string | null;
  feedbackContext: FeedbackContext;
  expandedAvatarTurnId: string | null;
  setExpandedAvatarTurnId: React.Dispatch<React.SetStateAction<string | null>>;
  onOpenUrl?: (url: string) => void;
  onOpenPreview?: (url: string) => void;
  onSendApprovalAnswers: (turnId: string, text: string) => Promise<ApproveSubmissionResult>;
  handlersRef: React.RefObject<TranscriptHandlers>;
}) {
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
  const previousTurn = (turn: Turn) => allTurns[(turnIndexMap.get(turn.id) ?? -1) - 1];
  const renderTurn = (t: Turn, groupIndex: number, prev: Turn | undefined) => {
    const showTimestamp = (() => {
      if (!t.createdAt) return false;
      if (!prev?.createdAt) return true;
      const gap = new Date(t.createdAt).getTime() - new Date(prev.createdAt).getTime();
      if (!Number.isFinite(gap)) return true;
      if (gap >= CHAT_TURN_GAP_MIN_MS) return true;
      return prev.role !== t.role;
    })();
    const branchNav = (() => {
      if (readOnly) return undefined;
      const { siblings, index } = siblingIndex.get(t.id) ?? { siblings: [] as Turn[], index: 0 };
      if (siblings.length <= 1) return undefined;
      return {
        index,
        total: siblings.length,
        onPrev: () => void handlersRef.current.switchBranch(t.id, -1),
        onNext: () => void handlersRef.current.switchBranch(t.id, 1),
      };
    })();
    const replyable = !readOnly && isTurnReplyable(t);
    // One failure, one Retry: the card has it while it is open (#7312).
    const cardRetries = failureCardShown && Boolean(t.error) && t.id === latestAssistantId;
    return (
      <TurnRow
        key={t.id}
        turn={t}
        familiar={familiar}
        announceLifecycle={t.id === latestAssistantId}
        foldFaded={fadedGroups.has(groupIndex)}
        showTimestamp={showTimestamp}
        found={foundTurnId === t.id}
        onEdit={!readOnly && t.role === "user" && t.text.trim() ? () => handlersRef.current.editTurnInComposer(t) : undefined}
        onRegenerate={!readOnly && !cardRetries && canRegenerateTurn(allTurns, busy, t) ? () => handlersRef.current.regenerateFor(t)?.() : undefined}
        onContinue={canContinueStoppedReply(allTurns, t, { busy, readOnly, saved }) ? () => handlersRef.current.continueStoppedReply(t.id) : undefined}
        onReply={replyable ? () => handlersRef.current.replyFor(t)?.() : undefined}
        onAskAbout={replyable ? (quote) => handlersRef.current.askAboutFor(t)?.(quote) : undefined}
        readerPrompt={readerPromptForTurn(allTurns, t)}
        onRerunWith={!readOnly && canRerunTurn(allTurns, busy, t) ? (prompt) => handlersRef.current.rerunWithFor(t)?.(prompt) : undefined}
        onOpenUrl={onOpenUrl}
        onOpenPreview={onOpenPreview}
        onRequest={readOnly ? undefined : (prompt) => void handlersRef.current.send(prompt)}
        approvalDisabledReason={readOnly
          ? "Offline copies are read only. Reconnect before answering."
          : busy
            ? "Wait for the current response before sending answers."
            : allTurns.at(-1)?.id !== t.id
              ? "This request is from an earlier turn. Reply in the composer instead."
              : t.persistedTurnId === null ? APPROVAL_RELOAD_REQUIRED : undefined}
        onSendApprovalAnswers={onSendApprovalAnswers}
        handlersRef={handlersRef}
        feedbackContext={readOnly ? undefined : feedbackContext}
        expanded={expandedAvatarTurnId === t.id}
        onToggleAvatar={() => setExpandedAvatarTurnId((cur) => (cur === t.id ? null : t.id))}
        branchNav={branchNav}
        autoApprovalPending={isAutoApprovalPending(autoMission, allTurns, t.id)}
      />
    );
  };
  const rows = renderGroups.map((g, groupIndex) => {
    if (g.kind === "single") {
      const t = g.turn;
      const prev = previousTurn(t);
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
      const row = renderTurn(t, groupIndex, prev);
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
        {g.turns.map((turn) => renderTurn(turn, groupIndex, previousTurn(turn)))}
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
export function TurnRowImpl({
  turn,
  familiar,
  announceLifecycle,
  showTimestamp = true,
  found = false,
  foldFaded = false,
  onEdit,
  onRegenerate,
  onContinue,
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
  onSendApprovalAnswers,
  handlersRef,
  feedbackContext,
  branchNav,
  autoApprovalPending = false,
}: {
  turn: Turn;
  /** User-authored artifact feedback remains a normal chat send. */
  onRequest?: (prompt: string) => void;
  approvalDisabledReason?: string;
  onSendApprovalAnswers: (turnId: string, text: string) => Promise<ApproveSubmissionResult>;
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
  /** Go on from the reply the person stopped: the chat's last turn only (#7104). */
  onContinue?: () => void;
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
  useOutsidePress(avatarWrapRef, onToggleAvatar, { enabled: expanded, event: "pointerdown" });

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
  // A chat can move to another familiar, so a call is named by what its reply
  // recorded, never by who has the chat now (#7172).
  const roster = useHandoffDelivery()?.familiars;
  const answeredBy = turn.responseMetadata?.familiarId;
  const toolCaller = !answeredBy ? null
    : (answeredBy === familiar.id ? familiar : roster?.find((entry) => entry.id === answeredBy))?.display_name ?? null;
  const rawText = turn.role === "assistant" ? turn.text : "";
  const pending = turn.role === "assistant" && Boolean(turn.pending);
  const [streamedTurnId, setStreamedTurnId] = useState(pending ? turn.id : null);
  if (pending && streamedTurnId !== turn.id) setStreamedTurnId(turn.id);
  // Asking from the More menu opens the answer under the reply (#7312). Asking
  // again starts a fresh check.
  const [authorChecks, setAuthorChecks] = useState(0);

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
                    <AttachmentList attachments={turn.attachments.filter((a) => !isInlineImageAttachment(a) && !isInlineMediaAttachment(a))} origin={turn.role === "user" ? USER_ATTACHMENT_ORIGIN : undefined} />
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
  // Workflow builder changes (#6821) while streaming: closed coven:flow-ops
  // blocks mount their cards (and apply) right away, and every block, including
  // a half-written tail, is kept out of the streaming prose.
  const streamingFlowOps = pending ? sliceFlowOpsBlocks(presentedProjection.visible) : null;
  const streamingFlowOpsActive = Boolean(
    streamingFlowOps && (streamingFlowOps.pending || streamingFlowOps.pieces.some((piece) => piece.kind === "flow-ops")),
  );
  const streamingVisibleText = streamingFlowOpsActive && streamingFlowOps
    ? streamingFlowOps.pieces.map((piece) => (piece.kind === "text" ? piece.text : "\n")).join("")
    : presentedProjection.visible;
  const streamingModel = createStreamingTurnViewModel({
    turnId: turn.id,
    visibleText: pending ? streamingVisibleText : visible,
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
                splitSegmentsForSpecs(splitSegmentsForUiBlocks(splitSegmentsForFlowOps([{ kind: "text", text: protectedQuestions.text }])), onOpenUrl),
                onOpenPreview,
                onOpenUrl,
              ),
            ),
            (text) => onSendApprovalAnswers(turn.id, text),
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

  const settlingFallback = (text: string) => streamedTurnId === turn.id
    ? <SettlingMarkdownBlock text={text} turnId={turn.id} />
    : undefined;

  // A saved "please run /login" is a way to sign in, not a reply (#7201). A
  // chat on another computer keeps the words: Cave's window signs in this one.
  const signInNotice = !pending && turn.error && !turn.responseMetadata?.runtime?.startsWith("ssh:")
    ? savedSignInNotice(visible, turn.responseMetadata?.harness ?? familiar.harness)
    : null;
  const proseContent =
    signInNotice
      ? <RuntimeSignInNotice failure={signInNotice} />
      : !pending
      ? renderSegments
        ? renderSegments.map((segment, index) =>
            segment.kind === "text" ? (
              <ProgressiveMarkdownBlock
                key={`rich-prose-${index}`}
                text={segment.text}
                renderingFallback={settlingFallback(segment.text)}
              />
            ) : (
              <div key={segment.key} className="my-2">{segment.node}</div>
            ),
          )
        : <ProgressiveMarkdownBlock text={visible} renderingFallback={settlingFallback(visible)} />
      : undefined;
  const transcriptContent = timeline ? <>
    {reasoningContent}
    <ChatTurnTimeline entries={timeline} renderTool={(tool) => <ToolBlock tool={tool} />}
      renderReasoning={renderReasoning}
      renderText={(text, key, trailing) => {
        const projection = extractChatRenderedText(text, { pending });
        if (pending) {
          // Flow-ops blocks render as cards in the supplementary slot while
          // streaming (#6821); keep their JSON out of the live prose.
          const liveText = projection.visible.includes("coven:flow-ops")
            ? sliceFlowOpsBlocks(projection.visible).pieces.map((piece) => (piece.kind === "text" ? piece.text : "\n")).join("")
            : projection.visible;
          const blocks = partitionStreamingMarkdown(liveText, { turnId: key, settled: !trailing });
          return <UiBlockStateScope key={key}><StreamingMarkdownBlocks {...blocks} live={trailing} /></UiBlockStateScope>;
        }
        return <UiBlockStateScope key={key}>{richProseSegments(projection.cardText).map((segment, index) => segment.kind === "text"
          ? <ProgressiveMarkdownBlock key={`prose-${index}`} text={segment.text} renderingFallback={settlingFallback(segment.text)} />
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
  const authorCheckSession = hasCheckableAuthor({ ...turn, pending }) && turn.persistedTurnId !== null
    ? feedbackContext?.sessionId
    : undefined;
  const supplementaryContent = (
    <div data-main-chat-supplementary-content={true}>
      {authorCheckSession && authorChecks > 0 ? (
        <ReplyAttribution key={authorChecks} checkOnOpen sessionId={authorCheckSession} turnId={turn.persistedTurnId ?? turn.id} text={turn.text} />
      ) : null}
      {streamingFlowOpsActive && streamingFlowOps
        ? streamingFlowOps.pieces.map((piece) =>
            piece.kind === "flow-ops" ? (
              <div key={`flow-ops-live-${piece.ordinal}`} className="my-2"><FlowOpsCard raw={piece.raw} /></div>
            ) : null,
          )
        : null}
      {/* Agent-produced inline attachments: images render full-bleed
          (e.g. /image generations), audio/video mount as players, and
          everything else stays a file chip that opens the lightbox. */}
      {turn.attachments?.length ? (
        <>
          <InlineImageAttachments attachments={turn.attachments} />
          <InlineMediaAttachments attachments={turn.attachments} />
          {turn.attachments.some((a) => !isInlineImageAttachment(a) && !isInlineMediaAttachment(a)) ? (
            <AttachmentList attachments={turn.attachments.filter((a) => !isInlineImageAttachment(a) && !isInlineMediaAttachment(a))} origin={{ kind: "familiar", name: familiar.display_name }} align="start" />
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
                          new CustomEvent("cave:changes-open"),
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
  // ride the response's status row ("Cody · Completed in 3m 01s · 09:30"), so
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
    <ToolCallerContext.Provider value={toolCaller}>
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
            className="cave-linear-turn-avatar-btn ui-touch-reach"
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
                // The status row already says "Failed"; the note marks where
                // text broke off, so a reply without any needs only the row.
                hideErrorNote={!showEmptySuccessfulFallback && !visible.trim()}
                label={familiar.display_name}
                messageId={turn.id}
                feedbackContext={feedbackContext ?? { familiarId: familiar.id }}
                onRegenerate={turn.error ? undefined : onRegenerate}
                onReply={onReply}
                onCheckAuthor={authorCheckSession ? () => setAuthorChecks((count) => count + 1) : undefined}
                onOpenUrl={onOpenUrl}
                assistantBody={
                  showEmptySuccessfulFallback ? (
                    <>
                      {transcriptContent ?? reasoningContent}
                      {supplementaryContent}
                      <ResponseRunDetails metadata={turn.responseMetadata} />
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
                      canContinue={Boolean(onContinue)}
                      onContinue={onContinue}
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
                      runDetails={turn.responseMetadata}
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
    </ToolCallerContext.Provider>
    </UiBlockStateScope>
  );
}

export type TurnRowProps = Parameters<typeof TurnRowImpl>[0];

/**
 * Memo comparator for {@link TurnRow}. Callback props are recreated on every
 * parent render (e.g. `onRegenerate={regenerateFor(t)}`), so comparing them by
 * identity would defeat memoization entirely. Instead we compare the stable
 * data (`turn` ref, familiar, the booleans) and the *presence* of each action —
 * the Edit / Regenerate / Reply buttons appear and disappear based on whether
 * the callback is defined (e.g. Regenerate hides while busy), and that flip is
 * what a row must re-render for. Returns true to skip the re-render.
 */
export function areTurnRowPropsEqual(prev: TurnRowProps, next: TurnRowProps): boolean {
  return (
    prev.turn === next.turn &&
    prev.familiar === next.familiar &&
    prev.announceLifecycle === next.announceLifecycle &&
    prev.showTimestamp === next.showTimestamp &&
    prev.found === next.found &&
    prev.foldFaded === next.foldFaded &&
    prev.expanded === next.expanded &&
    prev.onSendApprovalAnswers === next.onSendApprovalAnswers &&
    prev.handlersRef === next.handlersRef &&
    Boolean(prev.onEdit) === Boolean(next.onEdit) &&
    Boolean(prev.onRegenerate) === Boolean(next.onRegenerate) &&
    Boolean(prev.onContinue) === Boolean(next.onContinue) &&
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

export const TurnRow = memo(TurnRowImpl, areTurnRowPropsEqual);

