"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Switch } from "@opencoven/ui/components/ui/switch";
import { githubIcon, githubLabel, repoName } from "@/components/composer-linked-work-actions";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { useAnnouncer } from "@/components/ui/live-region";
import type { ChatHistoryState } from "@/lib/chat/history-load";
import type { ChatLinkedContext } from "@/lib/chat-linked-context";
import { isSyntheticLocalModel } from "@/lib/chat-model-state";
import { Icon } from "@/lib/icon";
import { useChatLink } from "./chat-link-context";
import { useShowThinking } from "@/lib/reasoning-visibility";
import type { Familiar, SessionRow } from "@/lib/types";

/** Configured selections for compose/launch UI; never a served-model report. */
export function visibleModelId(model: string | null | undefined, harness: string | null | undefined): string | null {
  const trimmed = model?.trim();
  if (!trimmed || isSyntheticLocalModel(trimmed, harness)) return null;
  return trimmed;
}

// Compact, always-visible linked-task chip for the mobile chat header. The
// task tied to this chat used to live only inside the kebab context menu; on
// mobile it now rides directly in the info header so the affiliation is
// visible without opening a menu. Tapping opens the task on the board.
export function MobileHeaderTask({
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

export function MobileChatContextMenu({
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
  const openChatLink = useChatLink();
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
                  openChatLink(item.url);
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
export const KEYBOARD_OPEN_THRESHOLD_PX = 120;

export function MobileChatActionStrip({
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
      <CovenButton variant="outline" density="compact"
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
      </CovenButton>
      <CovenButton variant="outline" density="compact" type="button" onClick={onRetry} disabled={!canRetry || busy} className="cave-mobile-action-chip">
        <Icon name="ph:arrow-clockwise" width={13} aria-hidden />
        Retry
      </CovenButton>
      <CovenButton variant="outline" density="compact" type="button" onClick={onStop} disabled={!canStop} className="cave-mobile-action-chip">
        <Icon name="ph:x-bold" width={13} aria-hidden />
        Stop
      </CovenButton>
      <CovenButton variant="outline" density="compact" type="button" onClick={onSummarize} disabled={busy} className="cave-mobile-action-chip">
        <Icon name="ph:magnifying-glass" width={13} aria-hidden />
        Summarize
      </CovenButton>
      <CovenButton variant="outline" density="compact"
        type="button"
        onClick={onAttach}
        disabled={!canAttach || busy}
        className="cave-mobile-action-chip"
        title="Attach images, videos, or files"
      >
        <Icon name="ph:paperclip" width={13} aria-hidden />
        Attach
      </CovenButton>
      <CovenButton variant="outline" density="compact" type="button" onClick={onVoice} disabled={!hasSession} className="cave-mobile-action-chip cave-mobile-action-chip--icon" aria-label="Start voice call">
        <Icon name="ph:phone" width={13} aria-hidden />
      </CovenButton>
    </div>
  );
}
