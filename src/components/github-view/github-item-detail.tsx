"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import {
  Group,
  Panel,
  Separator,
  useDefaultLayout,
  type PanelImperativeHandle,
} from "react-resizable-panels";
import { SeparatorHandle } from "@/components/ui/separator-handle";
import { useIsMobile } from "@/lib/use-viewport";
import { Icon, type IconName } from "@/lib/icon";
import { RelativeTime } from "@/components/ui/relative-time";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { useFocusTrap } from "@/lib/use-focus-trap";
import type { Familiar } from "@/lib/types";
import type { Card } from "@/lib/cave-board-types";
import type { GitHubItem } from "@/lib/github-tasks";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { MarkdownBlock } from "@/components/message-bubble";
import { GhReviewActions } from "@/components/gh-review-actions";
import { gfmAutolink } from "@/lib/gfm-autolink";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { openExternalUrl } from "@/lib/open-external";
import { deriveStage, GH_NEXT_STEP, type GhTone } from "@/lib/github-stage";
import { KIND_COLOR, KIND_DETAIL_LABEL, KIND_ICON } from "../github-view-data";
import {
  checkPresentation,
  useGitHubChecks,
  useGitHubItemDetail,
  type ChecksState,
  type ItemDetail,
} from "./github-view-client";
import { CopyButton, LinkedTaskChip, PersonChip } from "./github-profile-popover";
import {
  AddToBoardAction,
  OpenChatAction,
  SafeMergeAction,
  WatchRepoChip,
} from "./github-item-actions";

// Lazy-load the heavy comment thread / inline diff-hunk and checks list views
// so opening the GitHub activity stream does not eagerly parse DiffHunk + thread UI.
const GitHubComments = dynamic(
  () => import("./github-comments-checks").then((m) => m.GitHubComments),
  { ssr: false },
);
const GitHubChecks = dynamic(
  () => import("./github-comments-checks").then((m) => m.GitHubChecks),
  { ssr: false },
);

const GH_WORKSPACE_GROUP_ID = "cave.github.workspace.v1";
const GH_DETAIL_COLLAPSED_KEY = "cave:github:details-collapsed:v1";
// Icons-only rail the detail panel collapses to — keeps the expand control
// visible instead of vanishing the panel entirely (shell nav-rail pattern).
const GH_DETAIL_RAIL_PX = 40;
// Below this measured workspace width the side-by-side split would crush the
// table, so the detail stacks above the list instead. Measured on the pane,
// not the viewport — a drag-to-split pane can be narrow in a wide window.
const GH_SPLIT_MIN_PX = 760;

// Width persistence for the resizable split. Guards mirror shell.tsx's
// shellStorage: drop corrupt layouts, and drop rail-width saves — collapse
// state lives in its own pref, so a stale collapsed layout must never restore
// as a crushed "expanded" panel.
const ghWorkspaceStorage = {
  getItem(key: string): string | null {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const values = Object.values(parsed as Record<string, unknown>).filter(
              (v): v is number => typeof v === "number" && Number.isFinite(v),
            );
            if (values.length >= 2) {
              const sum = values.reduce((a, b) => a + b, 0);
              const anyCollapsed = values.some((v) => v >= 0 && v <= 6);
              if (anyCollapsed || sum < 98 || sum > 102) {
                window.localStorage.removeItem(key);
                return null;
              }
            }
          }
        } catch { /* not a layout object, pass through */ }
      }
      return raw;
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(key, value);
    } catch { /* ignore — strict privacy mode or storage quota */ }
  },
};

function readDetailCollapsedPref(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(GH_DETAIL_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDetailCollapsedPref(next: boolean): void {
  try {
    window.localStorage.setItem(GH_DETAIL_COLLAPSED_KEY, next ? "1" : "0");
  } catch { /* ignore */ }
}

export function GhWorkspace({ detail, children }: { detail: ReactNode; children: ReactNode }) {
  const isMobile = useIsMobile();
  // Until the first measurement lands, fall back to the viewport heuristic so
  // SSR and first paint agree with the CSS (chat-surface pattern).
  const [width, setWidth] = useState<number | null>(null);
  const roRef = useRef<ResizeObserver | null>(null);
  const measureRef = useCallback((el: HTMLDivElement | null) => {
    roRef.current?.disconnect();
    roRef.current = null;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width ?? el.clientWidth;
      setWidth((prev) => (prev === next ? prev : next));
    });
    ro.observe(el);
    roRef.current = ro;
  }, []);
  useEffect(() => () => roRef.current?.disconnect(), []);
  const split = width === null ? !isMobile : width >= GH_SPLIT_MIN_PX;

  const [collapsed, setCollapsed] = useState(readDetailCollapsedPref);
  const collapsedRef = useRef(collapsed);
  const detailPanelRef = useRef<PanelImperativeHandle | null>(null);
  // Last width the user actually saw expanded. expand() restores the panel's
  // "most recent size", but a panel that MOUNTS collapsed (persisted pref) has
  // no such size and would pop open at minSize — onResize seeds this ref from
  // the restored layout before the mount-time collapse lands.
  const lastExpandedPxRef = useRef<number | null>(null);
  const persistCollapsed = useCallback((next: boolean) => {
    collapsedRef.current = next;
    setCollapsed(next);
    writeDetailCollapsedPref(next);
  }, []);
  const toggleCollapsed = useCallback(() => {
    const next = !collapsedRef.current;
    // Flip the ref BEFORE the imperative call — collapse()/expand() fire
    // onLayoutChanged synchronously, and the save gate must already see the
    // new state or collapsing overwrites the saved width with the rail's.
    collapsedRef.current = next;
    const panel = detailPanelRef.current;
    if (next) {
      panel?.collapse();
    } else {
      panel?.expand();
      const px = lastExpandedPxRef.current;
      if (panel && px != null && px >= 100) panel.resize(`${Math.round(px)}px`);
    }
    persistCollapsed(next);
  }, [persistCollapsed]);

  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: GH_WORKSPACE_GROUP_ID,
    panelIds: ["gh-list", "gh-detail"],
    storage: ghWorkspaceStorage,
  });

  // The detail Panel remounts whenever the layout flips stacked → split;
  // re-apply the persisted collapse before paint so it never flashes open.
  // Capture the restored width first — collapsing this early means the panel
  // never reports an expanded onResize, so this is the only seed for the
  // width toggle-expand should return to.
  useLayoutEffect(() => {
    if (!split) return;
    const panel = detailPanelRef.current;
    if (panel && collapsedRef.current && !panel.isCollapsed()) {
      const px = panel.getSize().inPixels;
      if (px > GH_DETAIL_RAIL_PX + 8) lastExpandedPxRef.current = px;
      panel.collapse();
    }
  }, [split]);

  if (!split) {
    return (
      <div ref={measureRef} className="gh-workspace gh-workspace--stacked">
        {children}
        {collapsed ? (
          <button data-disclosure-trigger=""
            type="button"
            className="gh-detail-toggle-bar"
            aria-expanded={false}
            onClick={toggleCollapsed}
          >
            Show details
          </button>
        ) : (
          <div className="gh-detail-holder reveal-scope">
            {detail}
            <IconButton
              icon="ph:sidebar-simple"
              aria-label="Collapse details panel"
              aria-expanded
              size="sm"
              className="gh-detail-collapse reveal-on-hover"
              onClick={toggleCollapsed}
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div ref={measureRef} className="gh-workspace gh-workspace--split">
      <Group
        orientation="horizontal"
        className="gh-workspace-group"
        defaultLayout={defaultLayout}
        onLayoutChanged={(...args) => {
          // Never persist the collapsed rail as the saved width.
          if (!collapsedRef.current) onLayoutChanged(...args);
        }}
      >
        <Panel id="gh-list" className="gh-list-pane" minSize="320px">
          {children}
        </Panel>
        <Separator className="shell-separator gh-workspace-separator">
          <SeparatorHandle orientation="col" />
        </Separator>
        <Panel
          id="gh-detail"
          className="gh-detail-pane"
          defaultSize="380px"
          minSize="300px"
          maxSize="560px"
          collapsible
          collapsedSize={GH_DETAIL_RAIL_PX}
          panelRef={detailPanelRef}
          onResize={(size) => {
            // Dragging past minSize collapses without the toggle button —
            // keep the pref in sync with what the user can see.
            const px = size.inPixels ?? 0;
            const next = px <= GH_DETAIL_RAIL_PX + 8;
            if (!next) lastExpandedPxRef.current = px;
            if (next !== collapsedRef.current) persistCollapsed(next);
          }}
        >
          {collapsed ? (
            <div className="gh-detail-rail">
              <IconButton
                icon="ph:sidebar-simple"
                aria-label="Expand details panel"
                aria-expanded={false}
                size="sm"
                onClick={toggleCollapsed}
              />
            </div>
          ) : (
            <div className="gh-detail-holder reveal-scope">
              {detail}
              <IconButton
                icon="ph:sidebar-simple"
                aria-label="Collapse details panel"
                aria-expanded
                size="sm"
                className="gh-detail-collapse reveal-on-hover"
                onClick={toggleCollapsed}
              />
            </div>
          )}
        </Panel>
      </Group>
    </div>
  );
}

/** One merge precondition, and how close it is to clear. */
type LandingGate = {
  key: string;
  label: string;
  value: string;
  tone: GhTone;
  /** 0–1, drawn as the card's fill bar. */
  progress: number;
  title: string;
};

const GATE_ICON: Record<GhTone, IconName> = {
  ok: "ph:check",
  bad: "ph:x",
  warn: "ph:warning-circle",
  acc: "ph:sparkle",
  mute: "ph:circle",
};

/**
 * The three things that decide whether a pull request can land — CI, review,
 * mergeability — as one strip, read before the title's ink is dry.
 *
 * Each card says what it knows and nothing more: a precondition whose data
 * never arrived reports "not reported" in the muted tone rather than borrowing
 * a green from a sibling. Issues get no strip at all; they have no gates, and
 * three grey cards saying so would be worse than the space they cost.
 */
function landingGates(item: GitHubItem, detail: ItemDetail | null, checks: ChecksState): LandingGate[] {
  const data = checks.status === "ready" ? checks.data : null;
  const rollup = data?.rollup ?? item.checkStatus ?? null;
  const failed = (data?.runs ?? []).filter(
    (r) => checkPresentation(r.status, r.conclusion).bucket === "failed",
  ).length;
  const running = (data?.runs ?? []).filter(
    (r) => checkPresentation(r.status, r.conclusion).bucket === "running",
  ).length;

  const checksGate: LandingGate =
    rollup === "passing"
      ? { key: "checks", label: "checks", value: "all passed", tone: "ok", progress: 1, title: "Continuous integration" }
      : rollup === "failing"
        ? { key: "checks", label: "checks", value: failed ? `${failed} failed` : "failing", tone: "bad", progress: 0.4, title: "Continuous integration" }
        : rollup === "pending"
          ? { key: "checks", label: "checks", value: running ? `${running} running` : "running", tone: "warn", progress: 0.6, title: "Continuous integration" }
          : { key: "checks", label: "checks", value: "not reported", tone: "mute", progress: 0, title: "Continuous integration" };

  const tally = detail?.pull?.reviews ?? null;
  const reviewGate: LandingGate = !tally
    ? { key: "review", label: "review", value: "not reported", tone: "mute", progress: 0, title: "Review verdicts on this pull request" }
    : tally.changesRequested > 0
      ? { key: "review", label: "review", value: `${tally.changesRequested} requesting changes`, tone: "bad", progress: 0.25, title: "Review verdicts on this pull request" }
      : tally.approved > 0
        ? { key: "review", label: "review", value: `${tally.approved} approval${tally.approved === 1 ? "" : "s"}`, tone: "ok", progress: 1, title: "Review verdicts on this pull request" }
        : { key: "review", label: "review", value: "no verdict yet", tone: "warn", progress: 0.4, title: "Review verdicts on this pull request" };

  const pull = detail?.pull ?? null;
  const mergeState = pull?.mergeableState ?? "unknown";
  const mergeGate: LandingGate =
    pull == null
      ? { key: "merge", label: "merge", value: "not reported", tone: "mute", progress: 0, title: "Mergeability against the base branch" }
      : pull.mergeable === false || mergeState === "dirty"
        ? { key: "merge", label: "merge", value: "conflicts", tone: "bad", progress: 0.2, title: "Mergeability against the base branch" }
        : mergeState === "blocked"
          ? { key: "merge", label: "merge", value: "blocked by a rule", tone: "warn", progress: 0.5, title: "Mergeability against the base branch" }
          : mergeState === "behind"
            ? { key: "merge", label: "merge", value: "behind the base", tone: "warn", progress: 0.6, title: "Mergeability against the base branch" }
            : mergeState === "unstable"
              ? { key: "merge", label: "merge", value: "checks unstable", tone: "warn", progress: 0.6, title: "Mergeability against the base branch" }
              : mergeState === "draft"
                ? { key: "merge", label: "merge", value: "draft", tone: "mute", progress: 0, title: "Mergeability against the base branch" }
                : pull.mergeable === true
                  ? { key: "merge", label: "merge", value: "clean", tone: "ok", progress: 1, title: "Mergeability against the base branch" }
                  : { key: "merge", label: "merge", value: "computing…", tone: "mute", progress: 0, title: "Mergeability against the base branch" };

  return [checksGate, reviewGate, mergeGate];
}

/**
 * The gate strip. Below ~300px the three cards stop being cards — a value that
 * ellipses to nothing is not a signal — and collapse to one label-and-value row
 * each, measured on the element itself rather than the viewport so it still
 * works at a dragged split the media query knows nothing about.
 */
function LandingGateStrip({ gates }: { gates: LandingGate[] }) {
  const [tight, setTight] = useState(false);
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const width = Math.round(entries[0].contentRect.width);
      if (width > 0) setTight(width < 300);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={hostRef}
      role="group"
      aria-label="Landing signals"
      className={`gh-gates${tight ? " gh-gates--tight" : ""}`}
    >
      {gates.map((gate) => (
        <div key={gate.key} className={`gh-gate gh-tone--${gate.tone}`} title={`${gate.title} — ${gate.value}`}>
          <span className="gh-gate-label">
            <Icon name={GATE_ICON[gate.tone]} width={9} aria-hidden />
            <span className="gh-gate-label-text">{gate.label}</span>
          </span>
          <span className="gh-gate-value">{gate.value}</span>
          <span className="gh-gate-track" aria-hidden>
            <span className="gh-gate-fill" style={{ width: `${Math.round(gate.progress * 100)}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** A collapsible body section with a tone edge and a summary in its header. */
function GhSection({
  id,
  title,
  summary,
  tone = "mute",
  open,
  onToggle,
  count,
  children,
}: {
  id: string;
  title: string;
  summary?: string;
  tone?: GhTone;
  open: boolean;
  onToggle: () => void;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section data-gh-section={id} className={`gh-section gh-tone--${tone}`}>
      <button data-disclosure-trigger="verb" type="button" className="gh-section-head focus-ring" aria-expanded={open} onClick={onToggle}>
        <span className="gh-section-edge" aria-hidden />
        <span className="gh-section-title">{title}</span>
        {count != null ? <span className="gh-section-count">{count}</span> : null}
        <span className="gh-section-spacer" />
        {summary ? <span className="gh-section-summary">{summary}</span> : null}
      </button>
      {open ? <div data-disclosure-content="" className="gh-section-body">{children}</div> : null}
    </section>
  );
}

/**
 * The selected item, read in full.
 *
 * Three bands, in the order a triage decision actually needs them: a masthead
 * that identifies the item and states its landing gates; a scrolling body with
 * the brief, the conversation, the checks and the linked Cave work; and a
 * pinned "what to do next" drawer that names the one sentence of judgment and
 * puts the verbs under it. The drawer is pinned rather than appended because
 * the decision is what the panel is for — scrolling past the conversation to
 * find the buttons put the least-read content between you and the action.
 *
 * `focused` raises the same panel over the list as a modal read, through a
 * portal: an ancestor with `backdrop-filter` would otherwise become the
 * containing block for `position:fixed` and strand it inside the split.
 */
export function GitHubItemGlassPanel({
  item,
  linkedCards,
  familiars,
  resolvedById,
  cards,
  familiarsFailed = false,
  cardsFailed = false,
  countLabels,
  focused = false,
  backLabel = "Back to the list",
  onUnfocus,
  onJumpToSession,
  onFocusCard,
  onAfterLink,
}: {
  item: GitHubItem | null;
  linkedCards: Card[];
  familiars: Familiar[];
  resolvedById: Map<string, ResolvedFamiliar>;
  cards: Card[];
  familiarsFailed?: boolean;
  cardsFailed?: boolean;
  countLabels: Record<"pr" | "review_request" | "issue", string>;
  focused?: boolean;
  backLabel?: string;
  onUnfocus?: () => void;
  onJumpToSession?: (sessionId: string, familiarId?: string | null) => void;
  onFocusCard?: (cardId: string) => void;
  onAfterLink: () => void;
}) {
  const detailState = useGitHubItemDetail(item);
  const isPull = item != null && (item.kind === "pr" || item.kind === "review_request");
  const checksState = useGitHubChecks(item, isPull);
  const [open, setOpen] = useState<Record<string, boolean>>({ brief: true, talk: true, linked: true });
  const [factsOpen, setFactsOpen] = useState(false);
  // Collapsed by default, as in the design. Open, the drawer takes a third of a
  // quarter-width split and leaves the brief a couple of lines — so the
  // collapsed header carries the gate rollup instead, and one click gets the
  // verbs. The choice sticks for the visit: triage opens it once, not per row.
  const [nextOpen, setNextOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  // Focused, this is a real modal: trap the tab ring inside it, return focus to
  // whatever opened it, and let the hook own Escape. Inert while docked in the
  // split, where the panel is just another region of the page.
  useFocusTrap(focused, panelRef, { onEscape: onUnfocus });

  const toggle = useCallback((key: string) => {
    setOpen((prev) => ({ ...prev, [key]: prev[key] === false }));
  }, []);

  // Jump: open the section first, then scroll it under the sticky rail. The
  // section may still be collapsed on this frame, so measure on the next one.
  const jumpTo = useCallback((key: string) => {
    setOpen((prev) => ({ ...prev, [key]: true }));
    requestAnimationFrame(() => {
      const host = bodyRef.current;
      const target = host?.querySelector<HTMLElement>(`[data-gh-section="${key}"]`);
      if (!host || !target) return;
      const rail = host.querySelector<HTMLElement>(".gh-jump");
      const pad = 6 + (rail?.getBoundingClientRect().height ?? 0);
      const delta = target.getBoundingClientRect().top - host.getBoundingClientRect().top - pad;
      host.scrollTop = Math.max(0, host.scrollTop + delta);
    });
  }, []);

  if (!item) {
    return (
      <aside className="gh-glass-panel gh-glass-panel--empty" aria-label="GitHub item details">
        <Icon name="ph:git-pull-request" width={24} />
        <p>Select a GitHub item to inspect its key details.</p>
      </aside>
    );
  }

  const detail = detailState.status === "ready" ? detailState.detail : null;
  const rawState = detail?.state ?? item.state ?? "open";
  const merged = detail?.merged ?? false;
  const stateKind = merged ? "merged" : rawState === "closed" ? "closed" : "open";
  const stateLabel = merged ? "Merged" : stateKind === "closed" ? "Closed" : "Open";
  const openedNoun = isPull ? "pull request" : "issue";
  const detailLabel = KIND_DETAIL_LABEL[item.kind] ?? item.kind;
  const kindColor = KIND_COLOR[item.kind] ?? "var(--text-muted)";

  const rowFamiliars = Array.from(
    new Set(linkedCards.map((card) => card.familiarId).filter((id): id is string => Boolean(id))),
  );
  const sessionCard = linkedCards.find((card) => card.sessionId) ?? null;
  const sessionFamiliar = sessionCard?.familiarId ? resolvedById.get(sessionCard.familiarId) : null;
  const sessionLabel = sessionCard
    ? sessionFamiliar?.display_name ?? sessionCard.sessionId!.slice(0, 12)
    : null;

  const stage = deriveStage(item, { linkedCount: linkedCards.length, session: sessionLabel });
  const gates = landingGates(item, detail, checksState);
  const worstGate =
    gates.find((g) => g.tone === "bad")
    ?? gates.find((g) => g.tone === "warn")
    ?? gates.find((g) => g.tone === "mute")
    ?? null;
  const gateTone = worstGate?.tone ?? "ok";

  const labels = detail?.labels ?? [];
  const pull = detail?.pull ?? null;
  const facts: { key: string; value: string }[] = [
    { key: "repo", value: item.repo },
    { key: "branch", value: pull?.headRef || (sessionLabel ? `${sessionLabel} (Cave)` : "no local branch") },
    { key: "base", value: pull?.baseRef || "—" },
    {
      key: "size",
      value: pull
        ? `${pull.changedFiles} file${pull.changedFiles === 1 ? "" : "s"} · +${pull.additions} −${pull.deletions}`
        : "—",
    },
    { key: "assignees", value: (detail?.assignees ?? []).map((p) => p.login).join(", ") || "unassigned" },
    { key: "labels", value: labels.map((l) => l.name).join(", ") || "none" },
  ].filter((f) => f.value !== "—");

  const jumpTargets = [
    { key: "brief", label: "brief" },
    { key: "talk", label: "talk", count: detail?.comments },
    ...(isPull ? [{ key: "checks", label: "checks" }] : []),
    { key: "linked", label: "linked", count: linkedCards.length },
  ];

  const panel = (
    <aside
      ref={panelRef}
      // Docked, it is a labelled region. Raised over the list behind a scrim it
      // IS a modal, and saying so is what lets a screen reader treat it as one.
      role={focused ? "dialog" : undefined}
      aria-modal={focused ? true : undefined}
      tabIndex={focused ? -1 : undefined}
      className={`gh-glass-panel gh-detail${focused ? " is-focused" : ""}`}
      aria-label={`${detailLabel} details`}
    >
      {focused ? (
        <div className="gh-detail-focusbar">
          <button type="button" className="gh-detail-back focus-ring" onClick={onUnfocus}>
            <Icon name="ph:caret-left" width={10} aria-hidden />
            {backLabel}
          </button>
          <span className="gh-detail-spacer" />
          <span className="gh-detail-esc">Esc to close</span>
        </div>
      ) : null}

      <div className="gh-detail-mast">
        <div className="gh-detail-kindrow">
          <span className="gh-detail-kind" style={{ color: kindColor }}>
            <Icon name={KIND_ICON[item.kind] ?? "ph:github-logo"} width={12} aria-hidden />
            {detailLabel}
          </span>
          {item.number != null ? <span className="gh-detail-number">#{item.number}</span> : null}
          <span className={`gh-detail-state gh-detail-state--${stateKind}`}>
            <span className="gh-detail-state-dot" aria-hidden />
            {stateLabel}
          </span>
          <span className="gh-detail-spacer" />
          <CopyButton value={item.url} label="Copy the link to this item" />
        </div>

        <h2 className="gh-detail-title">{detail?.title ?? item.title}</h2>

        <div className="gh-detail-byline">
          {detail?.author ? <PersonChip person={detail.author} /> : null}
          <span className="gh-detail-byline-text">
            {detail?.author ? "opened this " : ""}
            {openedNoun}
            {" · "}
            <RelativeTime iso={detail?.createdAt ?? item.updatedAt} />
          </span>
        </div>

        {isPull ? <LandingGateStrip gates={gates} /> : null}

        <div className="gh-detail-verbs">
          <WatchRepoChip repo={item.repo} />
          <Button
            size="sm"
            variant="secondary"
            leadingIcon="ph:arrow-square-out"
            onClick={(e) => { e.preventDefault(); openExternalUrl(item.url); }}
          >
            Open on GitHub
          </Button>
          {isPull ? (
            <GhReviewActions
              pr={{
                repo: item.repo,
                number: item.number ?? null,
                title: detail?.title ?? item.title,
                state: stateKind,
                author: detail?.author?.login ?? null,
                url: detail?.htmlUrl ?? item.url,
                body: detail?.body ?? null,
              }}
              familiars={familiars}
            />
          ) : null}
          <button data-disclosure-trigger="verb"
            type="button"
            className="gh-detail-facts-toggle focus-ring"
            aria-expanded={factsOpen}
            onClick={() => setFactsOpen((v) => !v)}
          >

            Facts
          </button>
        </div>

        {factsOpen ? (
          <dl className="gh-facts">
            {facts.map((fact) => (
              <div key={fact.key} className="gh-facts-row">
                <dt>{fact.key}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>

      <div className="gh-detail-body" ref={bodyRef}>
        <nav className="gh-jump" aria-label="Jump to a section">
          {jumpTargets.map((target) => (
            <button
              key={target.key}
              type="button"
              className="gh-jump-pill focus-ring"
              onClick={() => jumpTo(target.key)}
            >
              {target.label}
              {target.count ? <span className="gh-jump-count">{target.count}</span> : null}
            </button>
          ))}
        </nav>

        <GhSection
          id="brief"
          title="brief"
          summary={open.brief === false ? "what this is" : undefined}
          open={open.brief !== false}
          onToggle={() => toggle("brief")}
        >
          {detailState.status === "loading" ? (
            <p className="gh-glass-muted">Loading the description…</p>
          ) : detailState.status === "error" ? (
            <p className="gh-glass-muted">Couldn’t load the description — open on GitHub for the full thread.</p>
          ) : detail?.body?.trim() ? (
            <MarkdownBlock text={gfmAutolink(detail.body, { repo: item.repo })} className="gh-issue-body" />
          ) : (
            <p className="gh-glass-muted">No description provided.</p>
          )}
          {labels.length > 0 ? (
            <div className="gh-detail-labels">
              {labels.map((label) => (
                <span key={label.name} className="gh-detail-label">{label.name}</span>
              ))}
            </div>
          ) : null}
        </GhSection>

        <div data-gh-section="talk">
          <GitHubComments item={item} detail={detail} />
        </div>

        {isPull ? (
          <div data-gh-section="checks">
            <GitHubChecks item={item} state={checksState} />
          </div>
        ) : null}

        <GhSection
          id="linked"
          title="linked work"
          tone={linkedCards.length > 0 ? "acc" : "mute"}
          count={linkedCards.length}
          open={open.linked !== false}
          onToggle={() => toggle("linked")}
        >
          {linkedCards.length > 0 ? (
            <div className="gh-glass-linked">
              {linkedCards.slice(0, 4).map((card) => (
                <LinkedTaskChip
                  key={card.id}
                  card={card}
                  familiar={card.familiarId ? resolvedById.get(card.familiarId) ?? null : null}
                  onFocusCard={onFocusCard}
                />
              ))}
            </div>
          ) : (
            <p className="gh-glass-muted">No Cave tasks linked yet.</p>
          )}
          {rowFamiliars.length > 0 ? (
            <div className="gh-glass-familiars" aria-label="Linked familiars">
              {rowFamiliars.slice(0, 5).map((familiarId) => {
                const familiar = resolvedById.get(familiarId);
                if (!familiar) return null;
                return (
                  <span key={familiarId} title={familiar.display_name}>
                    <FamiliarAvatar familiar={familiar} size="sm" />
                  </span>
                );
              })}
            </div>
          ) : null}
        </GhSection>
      </div>

      <div className={`gh-next${nextOpen ? " is-open" : ""}`}>
        <button data-disclosure-trigger="verb"
          type="button"
          className="gh-next-head focus-ring"
          aria-expanded={nextOpen}
          onClick={() => setNextOpen((v) => !v)}
        >

          <span className="gh-next-title">what to do next</span>
          <span className="gh-detail-spacer" />
          {isPull ? (
            // The headline, not all three values concatenated: collapsed, this
            // line has room for one fact, and the one worth having is whichever
            // gate is furthest from clear.
            <span className={`gh-next-rollup gh-tone--${gateTone}`}>
              <span className="gh-next-rollup-dot" aria-hidden />
              {worstGate ? `${worstGate.label} — ${worstGate.value}` : "every gate clear"}
            </span>
          ) : null}
        </button>

        {nextOpen ? (
          <div data-disclosure-content="" className="gh-next-body">
            <p className={`gh-next-card gh-tone--${stage.tone}`}>{GH_NEXT_STEP[stage.key]}</p>

            <div className="gh-next-verbs">
              <OpenChatAction
                item={item}
                linkedCards={linkedCards}
                familiars={familiars}
                cards={cards}
                familiarsFailed={familiarsFailed}
                cardsFailed={cardsFailed}
                onJumpToSession={onJumpToSession}
                onAfterLink={onAfterLink}
              />
              <AddToBoardAction
                item={item}
                familiars={familiars}
                cards={cards}
                familiarsFailed={familiarsFailed}
                cardsFailed={cardsFailed}
                onAfterLink={onAfterLink}
              />
              <SafeMergeAction item={item} linkedCards={linkedCards} familiars={familiars} familiarsFailed={familiarsFailed} />
            </div>

            <dl className="gh-next-wire">
              <div className="gh-facts-row">
                <dt>github</dt>
                <dd>
                  {stateLabel.toLowerCase()}
                  {isPull && pull ? ` · ${pull.commits} commit${pull.commits === 1 ? "" : "s"}` : ""}
                  {isPull ? ` · ${gates[0].value}` : ""}
                </dd>
              </div>
              <div className="gh-facts-row">
                <dt>local</dt>
                <dd>{sessionLabel ? `${sessionLabel} has this open` : "not checked out locally"}</dd>
              </div>
            </dl>

            <div className="gh-next-stats" aria-label="GitHub activity counts">
              <span className="gh-next-stat"><span>PRs</span><strong>{countLabels.pr}</strong></span>
              <span className="gh-next-stat"><span>Reviews</span><strong>{countLabels.review_request}</strong></span>
              <span className="gh-next-stat"><span>Issues</span><strong>{countLabels.issue}</strong></span>
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );

  if (!focused) return panel;
  return createPortal(
    <div className="gh-detail-overlay">
      <div className="gh-detail-scrim" onClick={onUnfocus} aria-hidden />
      {panel}
    </div>,
    document.body,
  );
}
