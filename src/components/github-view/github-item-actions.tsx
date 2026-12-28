"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/lib/icon";
import { Button } from "@/components/ui/button";
import { Popover } from "@/components/ui/popover";
import { useAnnouncer } from "@/components/ui/live-region";
import { openTaskWorkOnBoard, taskWorkHandoffFrom } from "@/lib/task-work-handoff";
import type { Familiar } from "@/lib/types";
import type { Card } from "@/lib/cave-board-types";
import type { GitHubItem } from "@/lib/github-tasks";
import { GitHubActionPopover, type PopoverMode } from "@/components/github-action-popover";
import {
  fetchGitHubSubscriptionsWatched,
  postBoardCardChatRequest,
  postGitHubWorktreeRequest,
  toggleGitHubRepoWatchRequest,
} from "./github-view-client";

export function OpenChatAction({
  item,
  linkedCards,
  familiars,
  cards,
  familiarsFailed = false,
  cardsFailed = false,
  onJumpToSession,
  onAfterLink,
}: {
  item: GitHubItem;
  linkedCards: Card[];
  familiars: Familiar[];
  cards: Card[];
  familiarsFailed?: boolean;
  cardsFailed?: boolean;
  onJumpToSession?: (sessionId: string, familiarId?: string | null) => void;
  onAfterLink: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Anchors the portalled panels. They are rendered through Popover rather than
  // positioned inside this wrapper: the buttons sit in `.gh-next-body`, which
  // is `overflow-y:auto; overflow-x:hidden` inside a drawer capped at
  // `max-height:min(66%,340px)`, so an absolutely-positioned panel opening
  // downward from a low anchor was clipped on BOTH axes and rendered as an
  // unreadable sliver (cave-cadp4). Popover portals out of every clipping
  // ancestor and flips above the anchor when there is no room below.
  const anchorRef = useRef<HTMLDivElement>(null);

  async function openChatForCard(cardId: string) {
    const target = cards.find((c) => c.id === cardId);
    setBusy(true);
    setError(null);
    const result = await postBoardCardChatRequest(cardId, target?.familiarId ?? null);
    setBusy(false);
    setPickerOpen(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onAfterLink();
    // A native task chat still owes its first prompt; only the Board's work
    // view sends it once and dispatches the task (#6562).
    const handoff = taskWorkHandoffFrom(cardId, result.json);
    if (handoff) {
      openTaskWorkOnBoard(handoff);
      return;
    }
    onJumpToSession?.(result.json.sessionId as string, result.json.familiarId as string | null);
  }

  function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    setError(null);
    if (linkedCards.length === 0) {
      setPopoverOpen(true);
      return;
    }
    if (linkedCards.length === 1) {
      void openChatForCard(linkedCards[0].id);
      return;
    }
    setPickerOpen((v) => !v);
  }

  const label =
    linkedCards.length === 0
      ? "Start"
      : linkedCards.length === 1
        ? "Open"
        : `Open (${linkedCards.length})`;
  const title = linkedCards.length === 0 ? "Start chat" : "Open chat";

  return (
    <div className="gh-action-wrap" ref={anchorRef}>
      <Button
        size="xs"
        variant="secondary"
        leadingIcon="ph:chat-circle-dots"
        onClick={handleClick}
        disabled={busy}
        title={title}
      >
        {label}
      </Button>

      {error && <span className="gh-action-error" role="img" aria-label={`Error: ${error}`} title={error}>!</span>}

      <Popover
        open={pickerOpen && linkedCards.length > 1}
        onOpenChange={setPickerOpen}
        anchorRef={anchorRef}
        placement="bottom-end"
        minWidth={220}
        ariaLabel="Open chat for"
        className="gh-action-popover"
      >
        <div onClick={(e) => e.stopPropagation()}>
          <p className="gh-action-popover-title">Open chat for…</p>
          <ul className="gh-action-popover-list">
            {linkedCards.map((c) => {
              const f = familiars.find((x) => x.id === c.familiarId);
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => void openChatForCard(c.id)}
                    disabled={busy}
                    className="gh-action-popover-item"
                  >
                    <span
                      className={`gh-task-chip-dot gh-task-chip-dot--${c.status}`}
                      aria-hidden
                    />
                    <span className="gh-action-popover-item-title">{c.title}</span>
                    {f && (
                      <span className="gh-action-popover-item-familiar">
                        {f.display_name}
                      </span>
                    )}
                    {c.sessionId && (
                      <Icon name="ph:chat-circle-dots" width={10} className="gh-task-chip-chat" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </Popover>

      <Popover
        open={popoverOpen}
        onOpenChange={setPopoverOpen}
        anchorRef={anchorRef}
        placement="bottom-end"
        minWidth={280}
        scrollStrategy="content"
        ariaLabel="Start chat"
        className="gh-action-popover gh-action-popover--wide"
      >
        <div onClick={(e) => e.stopPropagation()}>
          <GitHubActionPopover
            positioned={false}
            mode="chat"
            item={item}
            familiars={familiars}
            familiarsFailed={familiarsFailed}
            cards={cards}
            cardsFailed={cardsFailed}
            onClose={() => setPopoverOpen(false)}
          />
        </div>
      </Popover>
    </div>
  );
}

export function SafeMergeAction({
  item,
  linkedCards,
  familiars,
  familiarsFailed = false,
}: {
  item: GitHubItem;
  linkedCards: Card[];
  familiars: Familiar[];
  /** The familiars load FAILED — an empty list then means "couldn't load",
   *  not "none exist" (cave-59cv). */
  familiarsFailed?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const { announce } = useAnnouncer();
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // Same posture as OpenChatAction: Popover owns anchoring and dismissal, and
  // portals the panel out of the drawer's scroll container (cave-cadp4).
  const anchorRef = useRef<HTMLDivElement>(null);

  if (item.kind !== "pr" && item.kind !== "review_request") return null;

  const linkedCard = linkedCards.find((card) => card.cwd) ?? linkedCards[0] ?? null;
  // A linked card carries a familiar the user already chose for this work.
  // Absent that there is no correct default — safe merge creates a worktree and
  // drives a merge, so the familiar it lands on is the user's call, not
  // whichever one happens to sort first (cave-26sg4).
  const linkedFamiliarId = linkedCard?.familiarId ?? null;

  async function startSafeMerge(familiarId: string) {
    setPickerOpen(false);
    setBusy(true);
    setError(null);
    let safeMergeRoot: string | null = linkedCard?.cwd ?? null;
    let worktreeLine =
      "Worktree: no linked local project root was available; resolve the repo root before editing.";

    if (linkedCard?.cwd) {
      const json = await postGitHubWorktreeRequest({
        projectRoot: linkedCard.cwd,
        kind: item.kind,
        number: item.number ?? null,
        title: item.title,
      });
      if (!json.ok) {
        setError(json.error);
        setBusy(false);
        return;
      }
      safeMergeRoot = typeof json.worktree === "string" && json.worktree ? json.worktree : linkedCard.cwd;
      worktreeLine = `Worktree: ${json.worktree} (${json.created ? "created" : "reused"}). Branch: ${json.branch}.`;
      announce(`Worktree ${json.created ? "created" : "reused"} for the safe merge.`);
    }

    const initialPrompt = [
      `**Safely merge this PR: ${item.title}**`,
      `Repo: \`${item.repo}\`${item.number != null ? ` #${item.number}` : ""}`,
      `URL: ${item.url}`,
      worktreeLine,
      "",
      "Prefer the worktree path over switching branches in the shared checkout.",
      "Fetch latest refs, inspect the diff, verify mergeability, run the relevant checks, and only merge after verification evidence is clear.",
      "Use the repository's PR merge flow when available; do not push directly to main unless explicitly instructed.",
    ].join("\n");

    window.dispatchEvent(
      new CustomEvent("cave:agents-new-chat", {
        detail: { familiarId, projectRoot: safeMergeRoot ?? undefined, initialPrompt },
      }),
    );
    setBusy(false);
  }

  function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    setError(null);
    if (linkedFamiliarId) {
      void startSafeMerge(linkedFamiliarId);
      return;
    }
    setPickerOpen((v) => !v);
  }

  return (
    <div className="gh-action-wrap" ref={anchorRef}>
      <Button
        size="xs"
        variant="secondary"
        leadingIcon="ph:git-merge"
        onClick={handleClick}
        disabled={busy}
        aria-expanded={pickerOpen}
        title={linkedFamiliarId ? "Safely merge from a worktree" : "Safely merge — choose a familiar"}
      >
        {busy ? "Prep…" : "Merge"}
      </Button>
      {error && <span className="gh-action-error" role="img" aria-label={`Error: ${error}`} title={error}>!</span>}

      <Popover
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        anchorRef={anchorRef}
        placement="bottom-end"
        minWidth={220}
        ariaLabel="Merge with"
        className="gh-action-popover"
      >
        <div onClick={(e) => e.stopPropagation()}>
          <p className="gh-action-popover-title">Merge with…</p>
          {familiars.length === 0 ? (
            // An empty roster and a failed load are different claims: one says
            // "you have none", the other says "we could not tell".
            <p className="gh-action-popover-title">
              {familiarsFailed ? "Could not load your familiars." : "No familiars yet."}
            </p>
          ) : (
            <ul className="gh-action-popover-list">
              {familiars.map((f) => (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => void startSafeMerge(f.id)}
                    disabled={busy}
                    className="gh-action-popover-item"
                  >
                    <span className="gh-action-popover-item-title">{f.display_name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Popover>
    </div>
  );
}

export function AddToBoardAction({
  item,
  familiars,
  cards,
  familiarsFailed = false,
  cardsFailed = false,
  onAfterLink,
}: {
  item: GitHubItem;
  familiars: Familiar[];
  cards: Card[];
  familiarsFailed?: boolean;
  cardsFailed?: boolean;
  onAfterLink: () => void;
}) {
  const [mode, setMode] = useState<PopoverMode | null>(null);
  // Portalled for the same reason as the sibling actions (cave-cadp4).
  const anchorRef = useRef<HTMLDivElement>(null);

  function open(m: PopoverMode, e: React.MouseEvent) {
    e.stopPropagation();
    setMode(m);
  }
  function close() {
    setMode(null);
  }

  return (
    <div className="gh-action-wrap" ref={anchorRef}>
      <Button
        size="xs"
        variant="secondary"
        leadingIcon="ph:kanban"
        onClick={(e) => open("board", e)}
        title="Add to task"
      >
        Task
      </Button>
      <Popover
        open={mode !== null}
        onOpenChange={(next) => { if (!next) close(); }}
        anchorRef={anchorRef}
        placement="bottom-end"
        minWidth={280}
        scrollStrategy="content"
        ariaLabel="Add to task"
        className="gh-action-popover gh-action-popover--wide"
      >
        <div onClick={(e) => e.stopPropagation()}>
          {mode ? <GitHubActionPopover
            positioned={false}
            mode={mode}
            item={item}
            familiars={familiars}
            familiarsFailed={familiarsFailed}
            cards={cards}
            cardsFailed={cardsFailed}
            onClose={close}
            onComplete={onAfterLink}
          /> : null}
        </div>
      </Popover>
    </div>
  );
}

/**
 * Watch/unwatch the selected item's repo right from the detail panel — the
 * subscribe path for "the repo you're viewing" (cave-hlxn). Backed by
 * /api/github/subscriptions; the first watch also flips the watcher's master
 * switch on (watching a repo means you want its notifications). Hidden until
 * the current watch state is known so it never lies.
 */
export function WatchRepoChip({ repo }: { repo: string }) {
  const { announce } = useAnnouncer();
  const [watched, setWatched] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setWatched(null);
    void fetchGitHubSubscriptionsWatched(repo).then((isWatched) => {
      if (!cancelled && isWatched !== null) setWatched(isWatched);
    });
    return () => {
      cancelled = true;
    };
  }, [repo]);

  const toggle = async () => {
    if (watched === null || busy) return;
    setBusy(true);
    const ok = await toggleGitHubRepoWatchRequest(repo, watched);
    setBusy(false);
    if (ok) {
      setWatched(!watched);
      announce(
        watched
          ? `Unwatched ${repo}.`
          : `Watching ${repo} — new PRs and CI results land in your Inbox.`,
      );
    } else {
      // Refresh/patch failed — keep state and tell the user rather than guessing.
      announce(`Could not update the watch list for ${repo} — try again.`);
    }
  };

  if (watched === null) return null;
  return (
    <Button
      size="sm"
      variant="secondary"
      leadingIcon={watched ? "ph:bell-ringing" : "ph:bell"}
      aria-pressed={watched}
      disabled={busy}
      onClick={() => void toggle()}
      title={
        watched
          ? `Stop watching ${repo}`
          : `Watch ${repo} — new PRs and CI results land in your Inbox`
      }
    >
      {watched ? "Watching" : "Watch repo"}
    </Button>
  );
}
