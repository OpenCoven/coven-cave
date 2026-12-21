"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Input as CovenInput } from "@opencoven/ui/components/ui/input";
import { Textarea as CovenTextarea } from "@opencoven/ui/components/ui/textarea";
import { disclosureCount, Disclosure, DisclosureList, DisclosureSection } from "@/components/ui/disclosure";
import { SearchInput } from "@/components/ui/search-input";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Familiar, SessionRow } from "@/lib/types";
import type {
  BoardAgenticEnhanceState,
  Card,
  CardLifecycle,
  CardPriority,
  CardStatus,
} from "@/lib/cave-board-types";
import { withAgenticEnhance } from "@/lib/board-list-card";
import { STATUSES, PRIORITIES } from "@/lib/cave-board-types";
import type { CaveProject } from "@/lib/cave-projects";
import { LifecycleBadge } from "@/components/ui/lifecycle-badge";
import { runningTimeoutBadge } from "@/lib/board-running-timeout";
import { SkeletonRows } from "@/components/ui/skeleton";
import { assignedDisclosure, isPartial, type AssignedSourcesMeta } from "@/lib/github-assigned-meta";
import { usePausablePoll } from "@/lib/use-pausable-poll";
import { publishBoardChanged } from "@/lib/board-cache-events";
import { useFleetTokenEnabled } from "@/lib/omnigent/use-fleet-gate";
import { usePrefersReducedMotion } from "@/lib/use-prefers-reduced-motion";
import type { GitHubItem } from "@/lib/github-tasks";
import {
  mergeLinksWithGitHub,
  mergeTaskGitHubLinks,
  removeTaskGitHubLink,
  sameTaskGitHubTarget,
  taskGitHubLinkFromGitHubItem,
} from "@/lib/task-github";
import type { AsanaItem } from "@/lib/asana-tasks";
import {
  mergeLinksWithAsana,
  mergeTaskAsanaLinks,
  taskAsanaLinkFromAsanaItem,
} from "@/lib/task-asana";
import { Icon } from "@/lib/icon";
import { useIsCoarsePointer } from "@/lib/use-viewport";
import type { IconName } from "@/lib/icon";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { StandardSelect } from "@/components/ui/select";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { canonicalHarnessId } from "@/lib/harness-adapters";
import { inventoryProvenanceLabel, useRuntimeModelInventory } from "@/lib/use-runtime-model-options";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { HarnessFixActions } from "@/components/harness-fix-actions";
import { parseHarnessFailure } from "@/lib/harness-failure";
import { openFamiliarProjects } from "@/lib/familiar-projects-events";
import { useDateTimePrefs, formatDate, formatClock } from "@/lib/datetime-format";
import {
  cancelSystemBrowserUrlWindow,
  openExternalUrl,
  openSystemBrowserUrl,
  reserveSystemBrowserUrlWindow,
} from "@/lib/open-external";
import { InlineAsanaPATSetup } from "@/components/asana-connect-inline";
import { attachmentIcon, fileToAttachment, hasDraggedFiles } from "@/lib/chat-attachments";
import type { CardPatch } from "@/lib/board-card-ops";
import { sessionStatusTone, sessionStatusWord } from "@/lib/session-status";
import { BoardInspectorDebug } from "@/components/board-inspector-debug";
import { useProjectFamiliars } from "@/lib/use-project-familiars";
import { useProjects } from "@/lib/use-projects";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { BoardGateReview } from "./board-gate-review";
import { useAnnouncer } from "@/components/ui/live-region";
import { caveAgenticRecommendations } from "@/lib/feature-flags";
import { AGY_SURFACE_UNAVAILABLE } from "@/lib/agy-surfaces";

const DEFAULT_TIMEOUT_MS = 2 * 60 * 60 * 1000;

function formatAttachmentSize(size?: number): string {
  if (size == null) return "";
  if (size < 1024) return `${size} B`;
  const kb = size / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}
const GITHUB_PAT_URL = "https://github.com/settings/tokens/new?scopes=read:user,read:org,repo,notifications&description=Cave+local";

type LifecycleMove = { to: CardLifecycle; label: string; retry?: boolean };
const NEXT_MOVES: Record<CardLifecycle, LifecycleMove[]> = {
  queued:     [{ to: "dispatched", label: "dispatch" }, { to: "cancelled", label: "cancel" }],
  dispatched: [{ to: "running", label: "running" }, { to: "failed", label: "fail" }, { to: "cancelled", label: "cancel" }],
  running:    [{ to: "review", label: "review" }, { to: "completed", label: "complete" }, { to: "failed", label: "fail" }, { to: "cancelled", label: "cancel" }],
  review:     [{ to: "completed", label: "complete" }, { to: "failed", label: "fail" }],
  completed:  [],
  failed:     [{ to: "queued", label: "retry", retry: true }, { to: "cancelled", label: "cancel" }],
  cancelled:  [{ to: "queued", label: "re-queue" }],
};

function openProjectsSurface() {
  // Familiar → Projects. The helper latches before the mode flip, so the page
  // opens its Projects section even when the event loses the race (cave-c2zf).
  openFamiliarProjects();
}

type Props = {
  card: Card;
  familiars: Familiar[];
  sessions: SessionRow[];
  projects: CaveProject[];
  onClose: () => void;
  onPatch: (id: string, patch: CardPatch) => void | boolean | Promise<boolean>;
  onMoveStatus: (id: string, status: CardStatus) => void;
  onDelete: (id: string) => Promise<void>;
  onCardReplaced: (card: Card) => void;
  onOpenTaskWork?: (id: string) => Promise<void>;
  onOpenUrl?: (url: string) => void;
  chatLinking?: boolean;
  /** Surfaces an in-drawer error when /api/board/:id/chat fails (typically
   *  daemon offline → 502). Without this the failure only appears as a
   *  small banner at the top of the board, hidden behind the open drawer. */
  chatLinkError?: string | null;
  /** Harness-failure recovery: rebind the card's familiar to this adapter and
   *  re-run the task-chat start (provided only when chatLinkError is this card's). */
  onUseHarnessFix?: (harnessId: string) => void | Promise<void>;
  /** In-place folder confirmation for an unconfirmed-folder refusal (#6560),
   *  provided only when chatLinkError is this card's and names a project. The
   *  board-level banner sits behind this modal drawer, so it is offered here. */
  onConfirmFolder?: () => void | Promise<void>;
  confirmingFolder?: boolean;
};

function TimeoutBadge({ runningSince, timeoutMs }: { runningSince?: string; timeoutMs?: number }) {
  const [, setTick] = useState(0);
  // Re-render once a minute so the relative "running for…" text advances — paused
  // while the tab is hidden, refreshed on return (see usePausablePoll).
  usePausablePoll(() => setTick((n) => n + 1), 60_000);
  const now = Date.now();
  const timeout = timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const text = runningTimeoutBadge(runningSince, timeout, now);
  if (!text) return null;
  const over = runningSince ? now - new Date(runningSince).getTime() > timeout : false;
  return (
    <span className={`rounded border px-1.5 py-px text-[length:var(--text-2xs)] uppercase tracking-widest ${over ? "border-[color-mix(in_oklch,var(--color-danger)_40%,transparent)] bg-[color-mix(in_oklch,var(--color-danger)_10%,transparent)] text-[var(--color-danger)]" : "border-border bg-card text-muted-foreground"}`}>
      {text}
    </span>
  );
}

async function saveGithubPatRequest(body: Record<string, string>): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch("/api/github/pat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      return { ok: false, error: data?.error ?? "Failed to save." };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Network error — please try again." };
  }
}

async function postBoardEnhanceRequest(
  card: Pick<Card, "id">,
  payload: Record<string, unknown>,
): Promise<{ ok: true; card: Card } | { ok: false; code?: string; error?: string; network?: boolean }> {
  try {
    const response = await fetch(`/api/board/${card.id}/enhance`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-coven-cave-intent": "board-agentic-enhance",
      },
      body: JSON.stringify(payload),
    });
    const body = (await response.json().catch(() => null)) as {
      ok?: boolean;
      card?: Card;
      code?: string;
      error?: string;
    } | null;
    if (!response.ok || !body?.ok || !body.card) {
      return { ok: false, code: body?.code, error: body?.error };
    }
    return { ok: true, card: body.card };
  } catch {
    return { ok: false, network: true };
  }
}

async function postBoardLifecycleRequest(
  cardId: string,
  to: CardLifecycle,
  retry?: boolean,
): Promise<{ ok: true; card: Card } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/board/${cardId}/lifecycle`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to, retry }),
    });
    const json = await res.json();
    if (!json.ok) {
      return { ok: false, error: json.error ?? "failed" };
    }
    return { ok: true, card: json.card as Card };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "failed" };
  }
}

async function launchBoardFleetRun(boardCardId: string, title: string, familiarId?: string): Promise<void> {
  const systemBrowserReservation = reserveSystemBrowserUrlWindow();
  let systemBrowserReservationConsumed = false;
  try {
    const { startOmnigentRunFromBrowser } = await import("@/lib/omnigent/browser-run");
    const result = await startOmnigentRunFromBrowser({
      prompt: title,
      familiarId,
      boardCardId,
      title,
      source: "cave-board",
    });
    if (!result.ok) {
      window.alert(result.error);
      return;
    }
    systemBrowserReservationConsumed = true;
    void openSystemBrowserUrl(result.webUrl, { reservation: systemBrowserReservation });
  } finally {
    if (!systemBrowserReservationConsumed) {
      cancelSystemBrowserUrlWindow(systemBrowserReservation);
    }
  }
}

// ── Inline PAT Setup ─────────────────────────────────────────────────────────
function InlinePATSetup({ onSaved }: { onSaved: () => void }) {
  const [pat, setPat] = useState("");
  const [usernameInput, setUsernameInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const trimmedPat = pat.trim();
    const trimmedUser = usernameInput.trim();
    if (!trimmedPat && !trimmedUser) { setError("Enter a GitHub username or PAT."); return; }
    setSaving(true); setError(null);
    const body: Record<string, string> = {};
    if (trimmedPat) body.pat = trimmedPat;
    if (trimmedUser) body.username = trimmedUser;
    const result = await saveGithubPatRequest(body);
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onSaved();
  }

  return (
    <div className="[padding:10px_10px_var(--space-2)]! [display:flex]! [flex-direction:column]! [gap:var(--space-2)]!">
      <div className="[display:flex]! [align-items:center]! [gap:6px]! [margin-bottom:2px]!">
        <Icon name="ph:github-logo" width={14} className="text-[var(--text-muted)]" />
        <span className="[font-size:var(--text-xs)]! [font-weight:600]! [color:var(--text-secondary)]!">Connect GitHub</span>
      </div>
      <div className="[display:flex]! [flex-direction:column]! [gap:var(--space-1)]!">
        <label className="[font-size:var(--text-2xs)]! [color:var(--text-muted)]! [font-weight:500]!">GitHub username</label>
        <CovenInput density="compact" aria-label="GitHub username" type="text" value={usernameInput} onChange={(e) => setUsernameInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void save()} placeholder="your-username" />
      </div>
      <div className="[display:flex]! [flex-direction:column]! [gap:var(--space-1)]!">
        <label className="[font-size:var(--text-2xs)]! [color:var(--text-muted)]! [font-weight:500]!">
          Personal Access Token <span className="[font-weight:400]!">(optional)</span>
        </label>
        <CovenInput density="compact" aria-label="Personal access token" type="password" value={pat} onChange={(e) => setPat(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void save()} placeholder="ghp_…" />
      </div>
      {error && <p className="[font-size:var(--text-2xs)]! [color:var(--color-danger)]! [margin:0]!">{error}</p>}
      <div className="[display:flex]! [align-items:center]! [justify-content:space-between]! [margin-top:2px]!">
        <CovenButton variant="link" density="compact" type="button" onClick={() => void openExternalUrl(GITHUB_PAT_URL)}>
          Generate PAT →
        </CovenButton>
        <CovenButton variant="presence" density="compact" type="button" disabled={(!pat.trim() && !usernameInput.trim()) || saving} onClick={() => void save()}>
          {saving ? "Verifying…" : "Save"}
        </CovenButton>
      </div>
    </div>
  );
}

// ── GitHub attach ─────────────────────────────────────────────────────────────
const KIND_ICON: Record<string, string> = {
  pr: "ph:git-pull-request",
  issue: "ph:bug-bold",
  discussion: "ph:chat-teardrop-text-bold",
  repo: "ph:git-fork-bold",
};

const STATE_COLOR: Record<string, string> = {
  open: "text-[var(--color-success)]",
  merged: "text-violet-400",
  closed: "text-[var(--color-danger)]",
};

function taskGitHubLinkFromAssignedItem(item: GitHubItem) {
  return taskGitHubLinkFromGitHubItem(item);
}

function GitHubAttachSection({
  card,
  familiars,
  onPatch,
  onOpenUrl,
}: {
  card: Card;
  familiars: Familiar[];
  onPatch: (id: string, patch: CardPatch) => void;
  onOpenUrl?: (url: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<GitHubItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [patRejected, setPatRejected] = useState(false);
  // Completeness disclosure (cave-amx2m): the endpoint's per-source metadata,
  // rendered as one quiet line so a capped or half-loaded list never wears a
  // definitive "nothing assigned to you".
  const [disclosure, setDisclosure] = useState<string | null>(null);
  const [partial, setPartial] = useState(false);
  const [fetchKey, setFetchKey] = useState(0);
  const coarse = useIsCoarsePointer();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setErr(null);
    fetch("/api/github/assigned", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { ok: boolean; items?: GitHubItem[]; configured?: boolean; error?: string; patInvalid?: boolean; sources?: AssignedSourcesMeta }) => {
        // Drop a superseded/post-close response (open toggled or PAT re-saved).
        if (cancelled) return;
        if (d.ok) {
          setItems(d.items ?? []);
          setConfigured(d.configured ?? true);
          setPatRejected(false);
          setDisclosure(d.sources ? assignedDisclosure(d.sources, (d.items ?? []).length) : null);
          setPartial(d.sources ? isPartial(d.sources) : false);
        } else if (d.patInvalid) {
          // Rejected token: reopen the connect form (it was gated on
          // configured===false, unreachable with a stored-but-dead PAT).
          setItems([]);
          setConfigured(false);
          setPatRejected(true);
          setDisclosure(null);
          setPartial(false);
        } else {
          setErr(d.error ?? "failed");
          setDisclosure(null);
          setPartial(false);
        }
      })
      .catch(() => { if (!cancelled) setErr("fetch failed"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, fetchKey]); // fetchKey bumped to force refetch after PAT save

  const attachedUrls = new Set([...(card.links ?? []), ...(card.github ?? []).map((item) => item.url)]);

  const filtered = items.filter((item) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      item.title.toLowerCase().includes(q) ||
      item.repo.toLowerCase().includes(q) ||
      (item.number != null && String(item.number).includes(q))
    );
  });

  const attachedItems = mergeTaskGitHubLinks(
    card.github ?? [],
    ...items
      .filter((item) => attachedUrls.has(item.url) || (card.github ?? []).some(
        (attached) => sameTaskGitHubTarget(attached, taskGitHubLinkFromAssignedItem(item)),
      ))
      .map(taskGitHubLinkFromAssignedItem),
  );

  function attach(item: GitHubItem) {
    if (attachedItems.some((attached) => sameTaskGitHubTarget(attached, taskGitHubLinkFromAssignedItem(item)))) return;
    const github = mergeTaskGitHubLinks(card.github ?? [], taskGitHubLinkFromAssignedItem(item));
    onPatch(card.id, { github, links: mergeLinksWithGitHub(card.links, github) });
  }

  function detach(url: string) {
    const target = attachedItems.find((item) => item.url === url);
    if (target) onPatch(card.id, removeTaskGitHubLink(card.github ?? [], card.links, target));
  }

  function assignAgent(item: GitHubItem) {
    const fam = familiars.find(
      (f) => f.display_name?.toLowerCase() === item.repo?.toLowerCase()
    );
    // A session carries the prior familiar's harness/runtime context. Do not
    // relabel it as this familiar merely because a GitHub assignment matched.
    if (fam) onPatch(card.id, { familiarId: fam.id, sessionId: null });
  }

  const iconName = (k: string) => (KIND_ICON[k] ?? "ph:link") as IconName;

  return (
    <div className="board-drawer-field">
      <div className="board-drawer-field-label [display:flex]! [align-items:center]! [justify-content:space-between]!">
        <span className="[display:inline-flex]! [align-items:center]! [gap:5px]!">
          <Icon name="ph:github-logo" width={11} />
          GitHub
          {attachedItems.length > 0 && <span className="board-drawer-count-pill">{attachedItems.length}</span>}
        </span>
        <CovenButton data-disclosure-trigger=""
          variant="outline"
          density="compact"
          aria-expanded={open}
          type="button"
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name="ph:github-logo" width={11} />
          {open ? "Hide" : "Attach"}
        </CovenButton>
      </div>

      {attachedItems.length > 0 && (
        <div className="[display:flex]! [flex-direction:column]! [gap:var(--space-1)]! [margin-bottom:6px]!">
          {attachedItems.map((item) => (
            <div key={item.id} className="[display:flex]! [align-items:center]! [gap:6px]! [background:var(--bg-elevated)]! [border-radius:6px]! [padding:5px_var(--space-2)]! [border:1px_solid_var(--border-hairline)]!">
              <button
                type="button"
                className="board-github-attachment-open [flex:1]! [min-width:0]! [display:inline-flex]! [align-items:center]! [gap:6px]! [border:0]! [padding:0]! [background:transparent]! [color:var(--text-primary)]! [text-align:left]! [cursor:pointer]!"
                onClick={() => onOpenUrl?.(item.url)}
                title="Open in app browser"
              >
                <Icon name={iconName(item.kind)} width={12} className={STATE_COLOR[item.state ?? ""] ?? "text-[var(--text-muted)]"} />
                <span className="[flex:1]! [min-width:0]! [font-size:var(--text-xs)]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!">
                  {item.repo}{item.number != null ? " #" + item.number : ""} — {item.title}
                </span>
              </button>
              <CovenButton
                variant="ghost"
                density="compact"
                size="icon"
                aria-label="Detach"
                type="button"
                onClick={() => detach(item.url)}
                title="Detach"
              >
                <Icon name="ph:x-bold" width={9} />
              </CovenButton>
            </div>
          ))}
        </div>
      )}

      {open && (
        <div className="[border:1px_solid_var(--border-hairline)]! [border-radius:var(--radius-control)]! [overflow:hidden]! [background:var(--bg-raised)]!">
          <div className="border-b border-[var(--border-hairline)] p-2">
            <SearchInput
              autoFocus={!coarse}
              value={query}
              onValueChange={setQuery}
              onClear={() => setQuery("")}
              placeholder="Search PRs, issues…"
              aria-label="Search PRs, issues"
            />
          </div>

          <div className="[max-height:240px]! [overflow-y:auto]!">
            {loading && (
              <div className="[padding:10px]!"><SkeletonRows count={4} /></div>
            )}
            {err && (
              <div className="[padding:10px]! [font-size:var(--text-xs)]! [color:var(--color-danger)]!">{err}</div>
            )}
            {!loading && !err && configured === false && (
              <>
                {patRejected && (
                  <div className="[padding:10px_10px_0]! [font-size:var(--text-xs)]! [color:var(--color-danger)]!">
                    GitHub rejected the stored token (revoked or expired) — reconnect below.
                  </div>
                )}
                <InlinePATSetup onSaved={() => { setItems([]); setConfigured(null); setPatRejected(false); setFetchKey((k) => k + 1); }} />
              </>
            )}
            {/* cave-amx2m: the definitive empty claim is earned only by a
                complete response — a half-loaded list says so instead. */}
            {!loading && !err && configured !== false && filtered.length === 0 && items.length === 0 && (
              <div className="[padding:var(--space-3)_10px]! [font-size:var(--text-xs)]! [color:var(--text-muted)]! [text-align:center]!">
                {partial
                  ? "Couldn’t load all GitHub sources — there may be work this list can’t see."
                  : "No open issues, PRs, or review requests assigned to you."}
                {partial && (
                  <CovenButton
                    variant="outline"
                    density="compact"
                    type="button" className="ml-1.5"
                    onClick={() => setFetchKey((k) => k + 1)}
                  >
                    Retry
                  </CovenButton>
                )}
              </div>
            )}
            {!loading && !err && configured !== false && items.length > 0 && filtered.length === 0 && (
              <div className="[padding:var(--space-3)_10px]! [font-size:var(--text-xs)]! [color:var(--text-muted)]! [text-align:center]!">
                {disclosure ? `No matches in what loaded — ${disclosure}` : "No matches."}
              </div>
            )}
            {filtered.map((item) => {
              const attached = attachedItems.some((attached) => sameTaskGitHubTarget(attached, taskGitHubLinkFromAssignedItem(item)));
              const fam = familiars.find(
                (f) => f.display_name?.toLowerCase() === item.repo?.toLowerCase()
              );
              return (
                <div key={item.id} style={{
                  display: "flex", alignItems: "center", gap: 8,
                  padding: "7px 10px", borderBottom: "1px solid var(--border-hairline)",
                  background: attached ? "color-mix(in oklch, var(--accent-presence) 8%, var(--bg-raised))" : undefined,
                }}>
                  <Icon
                    name={iconName(item.kind)}
                    width={13}
                    className={STATE_COLOR[item.state ?? ""] ?? "text-[var(--text-muted)]"}
                  />
                  <div className="[flex:1]! [min-width:0]!">
                    <div className="[font-size:var(--text-xs)]! [font-weight:500]! [color:var(--text-primary)]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!">
                      {item.repo}{item.number != null ? " #" + item.number : ""}
                    </div>
                    <div className="[font-size:var(--text-xs)]! [color:var(--text-muted)]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!">
                      {item.title}
                    </div>
                  </div>
                  <div className="[display:flex]! [gap:var(--space-1)]! [flex-shrink:0]!">
                    {fam && (
                      <CovenButton
                        variant="outline"
                        density="compact"
                        type="button"
                        title={"Assign to " + fam.display_name}
                        onClick={() => assignAgent(item)}
                      >
                        <Icon name="ph:user-bold" width={10} />
                        {fam.display_name}
                      </CovenButton>
                    )}
                    <CovenButton
                      variant={attached ? "secondary" : "outline"}
                      density="compact"
                      aria-pressed={attached}
                      type="button"
                      onClick={() => attached ? detach(item.url) : attach(item)}
                    >
                      <Icon name={attached ? "ph:check-bold" : "ph:paperclip-bold"} width={10} />
                      {attached ? "Attached" : "Attach"}
                    </CovenButton>
                  </div>
                </div>
              );
            })}
            {/* Completeness footer (cave-amx2m): rides under a non-empty list
                whenever a source was capped or down, so partial never reads as
                complete. */}
            {!loading && !err && filtered.length > 0 && disclosure && (
              <div
                role="note"
                className="[padding:6px_10px]! [font-size:var(--text-2xs)]! [color:var(--text-muted)]! [border-top:1px_solid_var(--border-hairline)]! [display:flex]! [align-items:center]! [gap:6px]!"
              >
                <Icon name={partial ? "ph:warning-circle" : "ph:info"} width={11} className="shrink-0" />
                <span className="[flex:1]! [min-width:0]!">{disclosure}</span>
                {partial && (
                  <CovenButton
                    variant="outline"
                    density="compact"
                    type="button"
                    onClick={() => setFetchKey((k) => k + 1)}
                  >
                    Retry
                  </CovenButton>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}



// ── Asana attach ──────────────────────────────────────────────────────────────
// Mirrors GitHubAttachSection. Surfaces the connected user's incomplete Asana
// tasks (via /api/asana/assigned, populated once the Asana PAT is stored) so a
// card can be linked to the work it tracks. When no PAT is configured the
// inline connect form appears — the in-app "enable Asana" on-ramp.
function AsanaAttachSection({
  card,
  onPatch,
  onOpenUrl,
}: {
  card: Card;
  onPatch: (id: string, patch: CardPatch) => void;
  onOpenUrl?: (url: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AsanaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [patRejected, setPatRejected] = useState(false);
  const [fetchKey, setFetchKey] = useState(0);
  const coarse = useIsCoarsePointer();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setErr(null);
    // Scope to the card's familiar: the picker offers the Asana tasks THIS
    // agent is assigned to work with (per-agent enablement + workspace scope).
    const url = card.familiarId
      ? `/api/asana/assigned?familiarId=${encodeURIComponent(card.familiarId)}`
      : "/api/asana/assigned";
    fetch(url, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { ok: boolean; items?: AsanaItem[]; configured?: boolean; error?: string; patInvalid?: boolean }) => {
        if (cancelled) return;
        if (d.ok) {
          setItems(d.items ?? []);
          setConfigured(d.configured ?? true);
          setPatRejected(false);
        } else if (d.patInvalid) {
          // Rejected token: reopen the connect form with an explanation. The
          // raw 401 used to render here forever — and the form was gated on
          // configured===false, which a stored-but-dead PAT never satisfies
          // (cave-d6zq).
          setItems([]);
          setConfigured(false);
          setPatRejected(true);
        } else {
          setErr(d.error ?? "failed");
        }
      })
      .catch(() => { if (!cancelled) setErr("fetch failed"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, fetchKey, card.familiarId]); // fetchKey bumped to refetch after PAT save

  const attachedUrls = new Set([...(card.links ?? []), ...(card.asana ?? []).map((item) => item.url)]);

  const filtered = items.filter((item) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return item.title.toLowerCase().includes(q) || (item.projectName?.toLowerCase().includes(q) ?? false);
  });

  const attachedItems = mergeTaskAsanaLinks(
    card.asana ?? [],
    ...items.filter((i) => attachedUrls.has(i.url)).map(taskAsanaLinkFromAsanaItem),
  );

  function attach(item: AsanaItem) {
    if (attachedUrls.has(item.url)) return;
    const asana = mergeTaskAsanaLinks(card.asana ?? [], taskAsanaLinkFromAsanaItem(item));
    onPatch(card.id, { asana, links: mergeLinksWithAsana(card.links, asana) });
  }

  function detach(url: string) {
    const asana = (card.asana ?? []).filter((item) => item.url !== url);
    onPatch(card.id, { asana, links: card.links.filter((l) => l !== url) });
  }

  const subtitle = (item: { projectName?: string; dueOn?: string | null }) =>
    [item.projectName, item.dueOn ? `due ${item.dueOn}` : null].filter(Boolean).join(" · ");

  return (
    <div className="board-drawer-field">
      <div className="board-drawer-field-label [display:flex]! [align-items:center]! [justify-content:space-between]!">
        <span className="[display:inline-flex]! [align-items:center]! [gap:5px]!">
          <Icon name="ph:check-circle" width={11} />
          Asana
          {attachedItems.length > 0 && <span className="board-drawer-count-pill">{attachedItems.length}</span>}
        </span>
        <CovenButton data-disclosure-trigger=""
          variant="outline"
          density="compact"
          aria-expanded={open}
          type="button"
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name="ph:check-circle" width={11} />
          {open ? "Hide" : "Attach"}
        </CovenButton>
      </div>

      {attachedItems.length > 0 && (
        <div className="[display:flex]! [flex-direction:column]! [gap:var(--space-1)]! [margin-bottom:6px]!">
          {attachedItems.map((item) => (
            <div key={item.id} className="[display:flex]! [align-items:center]! [gap:6px]! [background:var(--bg-elevated)]! [border-radius:6px]! [padding:5px_var(--space-2)]! [border:1px_solid_var(--border-hairline)]!">
              <button
                type="button"
                className="board-github-attachment-open [flex:1]! [min-width:0]! [display:inline-flex]! [align-items:center]! [gap:6px]! [border:0]! [padding:0]! [background:transparent]! [color:var(--text-primary)]! [text-align:left]! [cursor:pointer]!"
                onClick={() => onOpenUrl?.(item.url)}
                title="Open in Asana"
              >
                <Icon name="ph:check-circle" width={12} className={item.completed ? "text-[var(--color-success)]" : "text-[var(--text-muted)]"} />
                <span className="[flex:1]! [min-width:0]! [font-size:var(--text-xs)]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!">
                  {item.title}{subtitle(item) ? ` — ${subtitle(item)}` : ""}
                </span>
              </button>
              <CovenButton
                variant="ghost"
                density="compact"
                size="icon"
                aria-label="Detach"
                type="button"
                onClick={() => detach(item.url)}
                title="Detach"
              >
                <Icon name="ph:x-bold" width={9} />
              </CovenButton>
            </div>
          ))}
        </div>
      )}

      {open && (
        <div className="[border:1px_solid_var(--border-hairline)]! [border-radius:var(--radius-control)]! [overflow:hidden]! [background:var(--bg-raised)]!">
          <div className="border-b border-[var(--border-hairline)] p-2">
            <SearchInput
              autoFocus={!coarse}
              value={query}
              onValueChange={setQuery}
              onClear={() => setQuery("")}
              placeholder="Search tasks, projects…"
              aria-label="Search tasks, projects"
            />
          </div>

          <div className="[max-height:240px]! [overflow-y:auto]!">
            {loading && (
              <div className="[padding:10px]!"><SkeletonRows count={4} /></div>
            )}
            {err && (
              <div className="[padding:10px]! [font-size:var(--text-xs)]! [color:var(--color-danger)]!">{err}</div>
            )}
            {!loading && !err && configured === false && (
              <>
                {patRejected && (
                  <div className="[padding:10px_10px_0]! [font-size:var(--text-xs)]! [color:var(--color-danger)]!">
                    Asana rejected the stored token (revoked or expired) — reconnect below.
                  </div>
                )}
                <InlineAsanaPATSetup onSaved={() => { setItems([]); setConfigured(null); setPatRejected(false); setFetchKey((k) => k + 1); }} />
              </>
            )}
            {!loading && !err && configured !== false && filtered.length === 0 && items.length === 0 && (
              <div className="[padding:var(--space-3)_10px]! [font-size:var(--text-xs)]! [color:var(--text-muted)]! [text-align:center]!">
                No incomplete tasks assigned to you.
              </div>
            )}
            {!loading && !err && configured !== false && items.length > 0 && filtered.length === 0 && (
              <div className="[padding:var(--space-3)_10px]! [font-size:var(--text-xs)]! [color:var(--text-muted)]! [text-align:center]!">No matches.</div>
            )}
            {filtered.map((item) => {
              const attached = attachedUrls.has(item.url);
              return (
                <div key={item.id} style={{
                  display: "flex", alignItems: "center", gap: 8,
                  padding: "7px 10px", borderBottom: "1px solid var(--border-hairline)",
                  background: attached ? "color-mix(in oklch, var(--accent-presence) 8%, var(--bg-raised))" : undefined,
                }}>
                  <Icon name="ph:check-circle" width={13} className="text-[var(--text-muted)]" />
                  <div className="[flex:1]! [min-width:0]!">
                    <div className="[font-size:var(--text-xs)]! [font-weight:500]! [color:var(--text-primary)]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!">
                      {item.title}
                    </div>
                    <div className="[font-size:var(--text-xs)]! [color:var(--text-muted)]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!">
                      {subtitle(item) || "Asana task"}
                    </div>
                  </div>
                  <div className="[display:flex]! [gap:var(--space-1)]! [flex-shrink:0]!">
                    <CovenButton
                      variant={attached ? "secondary" : "outline"}
                      density="compact"
                      aria-pressed={attached}
                      type="button"
                      onClick={() => attached ? detach(item.url) : attach(item)}
                    >
                      <Icon name={attached ? "ph:check-bold" : "ph:paperclip-bold"} width={10} />
                      {attached ? "Attached" : "Attach"}
                    </CovenButton>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Links ────────────────────────────────────────────────────────────────────
function LinksSection({
  card,
  onPatch,
  onOpenUrl,
}: {
  card: Card;
  onPatch: (id: string, patch: CardPatch) => void;
  onOpenUrl?: (url: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const links = card.links ?? [];

  function isValidUrl(value: string): boolean {
    return value.startsWith("http://") || value.startsWith("https://");
  }

  function addLink() {
    const url = draft.trim();
    if (!url || !isValidUrl(url)) return;
    if (links.includes(url)) return;
    onPatch(card.id, { ops: { linkOps: [{ op: "add", value: url }] } });
    setDraft("");
    inputRef.current?.focus();
  }

  function deleteLink(url: string) {
    onPatch(card.id, { ops: { linkOps: [{ op: "remove", value: url }] } });
  }

  return (
    <div className="board-drawer-field">
      {/* Header row */}
      <div className="board-drawer-field-label [display:flex]! [align-items:center]! [gap:6px]!">
        <Icon name="ph:link-simple" width={12} />
        Links
        {links.length > 0 && (
          <span className="[font-size:var(--text-2xs)]! [color:var(--text-muted)]! [background:var(--bg-elevated)]! [border-radius:var(--radius-control)]! [padding:1px_6px]!">
            {links.length}
          </span>
        )}
      </div>

      {/* Link list */}
      {links.length > 0 && (
        <ul className="[display:flex]! [flex-direction:column]! [gap:2px]! [margin-bottom:var(--space-2)]!">
          {links.map((link) => {
            const href = safeHref(link);
            return (
              <li
                key={link}
                className="[display:flex]! [align-items:center]! [gap:var(--space-2)]! [padding:5px_var(--space-2)]! [border-radius:6px]! [background:var(--bg-elevated)]! [border:1px_solid_var(--border-hairline)]!"
              >
                <Icon name="ph:link-simple" width={10} className="shrink-0 text-[var(--text-muted)]" />
                {href ? (
                  <button
                    type="button"
                    onClick={() => onOpenUrl?.(href)}
                    title="Open in app browser"
                    className="link-item-anchor [flex:1]! [font-size:var(--text-sm)]! [color:var(--text-primary)]! [text-decoration:none]! [text-align:left]! [border:0]! [padding:0]! [background:transparent]! [cursor:pointer]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!"
                  >
                    {formatLinkLabel(link)}
                  </button>
                ) : (
                  <span className="[flex:1]! [font-size:var(--text-sm)]! [color:var(--text-primary)]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!">
                    {link}
                  </span>
                )}
                <span className="step-actions [display:flex]! [align-items:center]! [gap:2px]!">
                  <CovenButton
                    variant="destructive-ghost"
                    density="compact"
                    size="icon"
                    aria-label="Remove link"
                    type="button"
                    onClick={() => deleteLink(link)}
                    title="Remove link"
                  >
                    <Icon name="ph:x-bold" width={9} />
                  </CovenButton>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {/* Add link input */}
      <div className="[display:flex]! [gap:6px]! [align-items:center]!">
        <CovenInput
          density="compact"
          aria-label="Link URL"
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); addLink(); } }}
          placeholder="Paste a URL…" className="flex-1"
        />
        <CovenButton
          variant="outline"
          density="compact"
          type="button"
          onClick={addLink}
          disabled={!draft.trim() || !isValidUrl(draft.trim())}
        >
          <Icon name="ph:plus-bold" width={11} />
          Add
        </CovenButton>
      </div>

      {/* CSS for hover reveal on link actions */}
      <style>{".link-item-anchor:hover { text-decoration: underline; } .step-actions { opacity: 0; transition: opacity 0.1s; } li:hover .step-actions, li:focus-within .step-actions { opacity: 1; } @media (prefers-reduced-motion: reduce) { .step-actions { transition: none; } }"}</style>
    </div>
  );
}

// ── Attachments ───────────────────────────────────────────────────────────────
// Files staged in a composer ride onto a card at creation; this section lets you
// add/remove them afterward. New files are converted client-side (fileToAttachment)
// and PATCHed — the server re-normalizes them lean (base64 image payloads stripped),
// so the same file → attachment pipeline as the composer, and an edit can't bloat
// cave-board.json.
const MAX_CARD_ATTACHMENTS = 10;

function AttachmentsSection({
  card,
  onPatch,
}: {
  card: Card;
  onPatch: (id: string, patch: CardPatch) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  // Drop-to-attach (parity with the home composer): dragDepthRef counts
  // enter/leave pairs so crossing child elements doesn't flicker the armed state.
  const [dropActive, setDropActive] = useState(false);
  const dragDepthRef = useRef(0);
  const attachments = card.attachments ?? [];
  const atCap = attachments.length >= MAX_CARD_ATTACHMENTS;

  async function addFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    const room = Math.max(0, MAX_CARD_ATTACHMENTS - attachments.length);
    if (room === 0) return;
    setBusy(true);
    const picked = Array.from(files).slice(0, room);
    const converted = await Promise.all(picked.map((file) => fileToAttachment(file)))
      .finally(() => setBusy(false));
    // Drop the composer-only `id`; the server re-normalizes to the lean shape.
    onPatch(card.id, {
      ops: { attachmentOps: [{ op: "add", attachments: converted.map(({ id: _id, ...rest }) => rest) }] },
    });
  }

  function removeAt(index: number) {
    const name = attachments[index]?.name;
    if (name) onPatch(card.id, { ops: { attachmentOps: [{ op: "remove", name }] } });
  }

  return (
    <div
      className="board-drawer-field"
      data-drop-active={dropActive || undefined}
      style={dropActive ? { outline: "1.5px dashed var(--accent-presence)", outlineOffset: 2, borderRadius: 8 } : undefined}
      onDragEnter={(e) => {
        if (!hasDraggedFiles(e.dataTransfer.types)) return;
        e.preventDefault();
        e.stopPropagation();
        if (busy || atCap) return;
        dragDepthRef.current += 1;
        setDropActive(true);
      }}
      onDragOver={(e) => {
        if (!hasDraggedFiles(e.dataTransfer.types)) return;
        e.preventDefault();
        e.stopPropagation();
        if (busy || atCap) return;
      }}
      onDragLeave={(e) => {
        if (!hasDraggedFiles(e.dataTransfer.types)) return;
        e.stopPropagation();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDropActive(false);
      }}
      onDrop={(e) => {
        dragDepthRef.current = 0;
        setDropActive(false);
        if (!hasDraggedFiles(e.dataTransfer.types)) return;
        e.preventDefault();
        e.stopPropagation();
        if (busy || atCap) return;
        void addFiles(e.dataTransfer.files);
      }}
    >
      <div className="board-drawer-field-label [display:flex]! [align-items:center]! [gap:6px]!">
        <Icon name="ph:paperclip" width={12} />
        Attachments
        {attachments.length > 0 && (
          <span className="[font-size:var(--text-2xs)]! [color:var(--text-muted)]! [background:var(--bg-elevated)]! [border-radius:var(--radius-control)]! [padding:1px_6px]!">
            {attachments.length}
          </span>
        )}
      </div>
      {attachments.length > 0 && (
        <ul className="[display:flex]! [flex-direction:column]! [gap:2px]! [margin-bottom:var(--space-2)]!">
          {attachments.map((att, i) => (
            <li
              key={`${att.name}-${i}`}
              className="[display:flex]! [align-items:center]! [gap:var(--space-2)]! [padding:5px_var(--space-2)]! [border-radius:6px]! [background:var(--bg-elevated)]! [border:1px_solid_var(--border-hairline)]!"
            >
              <Icon name={attachmentIcon(att)} width={11} className="shrink-0 text-[var(--text-muted)]" />
              <span className="[flex:1]! [font-size:var(--text-sm)]! [color:var(--text-primary)]! [overflow:hidden]! [text-overflow:ellipsis]! [white-space:nowrap]!" title={att.name}>
                {att.name}
              </span>
              <span className="[font-size:var(--text-2xs)]! [color:var(--text-muted)]! [flex-shrink:0]!">
                {formatAttachmentSize(att.size)}
              </span>
              <CovenButton
                variant="destructive-ghost"
                density="compact"
                size="icon"
                type="button"
                onClick={() => removeAt(i)}
                title={`Remove ${att.name}`}
                aria-label={`Remove ${att.name}`}
              >
                <Icon name="ph:x-bold" width={9} />
              </CovenButton>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }}
      />
      <CovenButton
        variant="outline"
        density="compact"
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={busy || atCap}
        title={atCap ? `Attachment limit reached (${MAX_CARD_ATTACHMENTS})` : "Attach files to this task — or drop them onto this section"}
      >
        <Icon name="ph:paperclip" width={11} />
        {busy ? "Adding…" : atCap ? "Limit reached" : dropActive ? "Drop files to attach" : "Add files"}
      </CovenButton>
    </div>
  );
}

// ── Steps ─────────────────────────────────────────────────────────────────────
function StepsSection({
  card,
  onPatch,
}: {
  card: Card;
  onPatch: (id: string, patch: CardPatch) => void;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const reducedMotion = usePrefersReducedMotion();

  const steps = card.steps ?? [];
  const doneCount = steps.filter((s) => s.done).length;
  const total = steps.length;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  function addStep() {
    const text = draft.trim();
    if (!text) return;
    // Pre-generate the id so the optimistic step and the persisted one match.
    onPatch(card.id, { ops: { stepOps: [{ op: "add", text, id: crypto.randomUUID() }] } });
    setDraft("");
    inputRef.current?.focus();
  }

  function toggleStep(id: string) {
    onPatch(card.id, { ops: { stepOps: [{ op: "toggle", id }] } });
  }

  function deleteStep(id: string) {
    onPatch(card.id, { ops: { stepOps: [{ op: "remove", id }] } });
  }

  // Schedule a step on the Gantt (group-by-task). Empty string clears the date.
  function setStepDate(id: string, field: "startDate" | "endDate", value: string) {
    onPatch(card.id, { ops: { stepOps: [{ op: "setDate", id, field, value: value || null }] } });
  }

  function reorderStep(id: string, dir: -1 | 1) {
    const idx = steps.findIndex((s) => s.id === id);
    const swap = idx + dir;
    if (idx < 0 || swap < 0 || swap >= steps.length) return;
    onPatch(card.id, { ops: { stepOps: [{ op: "reorder", id, dir }] } });
  }

  return (
    <div className="board-drawer-field">
      {/* Header row */}
      <div className="board-drawer-field-label [display:flex]! [align-items:center]! [justify-content:space-between]! [gap:var(--space-2)]!">
        <span className="[display:flex]! [align-items:center]! [gap:6px]!">
          <Icon name="ph:list-checks-bold" width={12} />
          Steps
          {total > 0 && (
            <span className="[font-size:var(--text-2xs)]! [color:var(--text-muted)]! [background:var(--bg-elevated)]! [border-radius:var(--radius-control)]! [padding:1px_6px]!">
              {doneCount}/{total}
            </span>
          )}
        </span>
        {total > 0 && (
          <span style={{ fontSize: 10, color: pct === 100 ? "var(--color-success)" : "var(--text-muted)" }}>
            {pct}%
          </span>
        )}
      </div>

      {/* Progress bar */}
      {total > 0 && (
        <div className="[height:2px]! [border-radius:2px]! [background:var(--border-hairline)]! [margin-bottom:var(--space-2)]! [overflow:hidden]!">
          <div style={{
            height: "100%",
            width: pct + "%",
            background: pct === 100 ? "var(--color-success)" : "var(--accent-presence)",
            transition: reducedMotion ? "none" : "width 0.2s ease, background 0.2s ease",
          }} />
        </div>
      )}

      {/* Step list */}
      {steps.length > 0 && (
        <ul className="[display:flex]! [flex-direction:column]! [gap:2px]! [margin-bottom:var(--space-2)]!">
          {steps.map((step, i) => (
            <li
              key={step.id}
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "flex-start",
                gap: 8,
                padding: "6px 8px",
                borderRadius: 6,
                background: step.done ? "color-mix(in oklch, var(--color-success) 6%, var(--bg-elevated))" : "var(--bg-elevated)",
                border: "1px solid var(--border-hairline)",
              }}
            >
              {/* Checkbox */}
              <button
                type="button"
                role="checkbox"
                aria-checked={step.done}
                aria-label={step.text || "Step"}
                onClick={() => toggleStep(step.id)}
                style={{
                  flexShrink: 0,
                  marginTop: 1,
                  width: 15,
                  height: 15,
                  borderRadius: 4,
                  border: step.done ? "none" : "1.5px solid var(--border-strong)",
                  background: step.done ? "var(--color-success)" : "transparent",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                  transition: reducedMotion ? "none" : "background 0.15s",
                }}
                title={step.done ? "Mark incomplete" : "Mark complete"}
              >
                {step.done && <Icon name="ph:check-bold" width={9} className="text-[var(--color-success-foreground)]" />}
              </button>

              {/* Text */}
              <span style={{
                flex: 1,
                fontSize: 12,
                lineHeight: 1.5,
                color: step.done ? "var(--text-muted)" : "var(--text-primary)",
                textDecoration: step.done ? "line-through" : "none",
                wordBreak: "break-word",
              }}>
                {step.text}
              </span>

              {/* Actions */}
              <span className="step-actions [display:flex]! [gap:2px]! [flex-shrink:0]!">
                {i > 0 && (
                  <CovenButton variant="ghost" density="compact" size="icon" aria-label="Move up" type="button"
                    onClick={() => reorderStep(step.id, -1)} title="Move up">
                    <Icon name="ph:arrow-up-bold" width={9} />
                  </CovenButton>
                )}
                {i < steps.length - 1 && (
                  <CovenButton variant="ghost" density="compact" size="icon" aria-label="Move down" type="button"
                    onClick={() => reorderStep(step.id, 1)} title="Move down">
                    <Icon name="ph:arrow-down-bold" width={9} />
                  </CovenButton>
                )}
                <CovenButton variant="destructive-ghost" density="compact" size="icon" aria-label="Delete step" type="button"
                  onClick={() => deleteStep(step.id)} title="Delete step">
                  <Icon name="ph:x-bold" width={9} />
                </CovenButton>
              </span>

              {/* Step schedule — places this step on the Gantt under "group by Task". */}
              <div className="[display:flex]! [flex-basis:100%]! [gap:6px]! [align-items:center]! [padding-left:23px]!">
                <CovenInput
                  density="compact"
                  type="date"
                  aria-label={`Start date for step: ${step.text}`}
                  value={step.startDate ?? ""}
                  onChange={(e) => setStepDate(step.id, "startDate", e.target.value)} className="w-auto"
                />
                <Icon name="ph:arrow-right" className="[font-size:var(--text-xs)]! [color:var(--text-muted)]!" />
                <CovenInput
                  density="compact"
                  type="date"
                  aria-label={`End date for step: ${step.text}`}
                  value={step.endDate ?? ""}
                  onChange={(e) => setStepDate(step.id, "endDate", e.target.value)} className="w-auto"
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      {/* Add step input */}
      <div className="[display:flex]! [gap:6px]! [align-items:center]!">
        <CovenInput
          density="compact"
          aria-label="Add a step"
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); addStep(); } }}
          placeholder="Add a step…" className="flex-1"
        />
        <CovenButton
          variant="outline"
          density="compact"
          type="button"
          onClick={addStep}
          disabled={!draft.trim()}
        >
          <Icon name="ph:plus-bold" width={11} />
          Add
        </CovenButton>
      </div>

      {/* CSS for hover reveal on step actions */}
      <style>{".step-actions { opacity: 0; transition: opacity 0.1s; } li:hover .step-actions, li:focus-within .step-actions { opacity: 1; }"}</style>
    </div>
  );
}

type BoardAgenticEnhanceProps = {
  card: Card;
  onCardReplaced: (card: Card) => void;
};

type BoardAgenticAction = "apply" | "dismiss" | "generate" | "revert";
type BoardAgenticProposal = NonNullable<Card["agenticEnhance"]>["proposals"][number];

function proposalStateLabel(state: NonNullable<Card["agenticEnhance"]>["proposals"][number]["state"]): string {
  switch (state) {
    case "auto-applied":
      return "Applied normalization";
    case "applied":
      return "Applied";
    case "reverted":
      return "Reverted";
    case "dismissed":
      return "Dismissed";
    case "blocked":
      return "Blocked";
    default:
      return "Proposal";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasField(value: Record<string, unknown>, field: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, field);
}

function displayValue(value: unknown): string {
  if (value === undefined) return "—";
  if (value === null) return "null";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value) ?? "[unrenderable value]";
  } catch {
    return "[unrenderable value]";
  }
}

function proposalDisplayPatch(proposal: BoardAgenticProposal): Record<string, unknown> | null {
  if (isRecord(proposal.patch)) return proposal.patch;
  const payload = proposal.recommendation.payload;
  return isRecord(payload) && isRecord(payload.patch) ? payload.patch : null;
}

function dependencyLabel(dependency: unknown): string {
  if (!isRecord(dependency)) return `Invalid dependency: ${displayValue(dependency)}`;
  return [
    `id: ${displayValue(dependency.id)}`,
    `kind: ${displayValue(dependency.kind)}`,
    `label: ${displayValue(dependency.label)}`,
    `state: ${displayValue(dependency.state)}`,
    `task: ${displayValue(dependency.taskId)}`,
    `reference: ${displayValue(dependency.ref)}`,
    `URL: ${displayValue(dependency.url)}`,
    `origin: ${displayValue(dependency.origin)}`,
  ].join(" · ");
}

function nextStepLabel(step: unknown): string {
  if (step === null || step === undefined) return "No next step";
  if (!isRecord(step)) return `Invalid next step: ${displayValue(step)}`;
  const inputs = step.inputs === undefined
    ? "—"
    : Array.isArray(step.inputs)
      ? step.inputs.map(displayValue).join(", ") || "—"
      : `Invalid inputs: ${displayValue(step.inputs)}`;
  return [
    `summary: ${displayValue(step.summary)}`,
    `actor: ${displayValue(step.actorFamiliarId)}`,
    `capability: ${displayValue(step.capability)}`,
    `target: ${displayValue(step.target)}`,
    `inputs: ${inputs}`,
    `approval: ${step.requiresApproval === true ? "required" : step.requiresApproval === false ? "not required" : `Invalid approval: ${displayValue(step.requiresApproval)}`}`,
    `origin: ${displayValue(step.origin)}`,
  ].join(" · ");
}

function githubLinkLabel(link: unknown): string {
  if (!isRecord(link)) return `Invalid GitHub reference: ${displayValue(link)}`;
  const labels = Array.isArray(link.labels)
    ? link.labels.map(displayValue).join(", ") || "—"
    : `Invalid labels: ${displayValue(link.labels)}`;
  return [
    `id: ${displayValue(link.id)}`,
    `kind: ${displayValue(link.kind)}`,
    `repository: ${displayValue(link.repo)}`,
    `number: ${displayValue(link.number)}`,
    `title: ${displayValue(link.title)}`,
    `URL: ${displayValue(link.url)}`,
    `state: ${displayValue(link.state)}`,
    `labels: ${labels}`,
  ].join(" · ");
}

function displayList(value: unknown, item: (entry: unknown) => string, empty: string): string[] {
  if (!Array.isArray(value)) return [`Invalid list: ${displayValue(value)}`];
  return value.length > 0 ? value.map(item) : [empty];
}

function primaryLabel(id: unknown, dependencies: unknown): string {
  if (id === null || id === undefined) return "No primary blocker";
  if (typeof id !== "string") return `Invalid primary blocker: ${displayValue(id)}`;
  const dependency = Array.isArray(dependencies)
    ? dependencies.find((entry) => isRecord(entry) && entry.id === id)
    : undefined;
  return dependency ? dependencyLabel(dependency) : `id: ${id} · reference: —`;
}

function ProposalDiffRow({
  label,
  current,
  proposed,
}: {
  label: string;
  current: readonly string[];
  proposed: readonly string[];
}) {
  const removed = current.filter((value) => !proposed.includes(value));
  const added = proposed.filter((value) => !current.includes(value));
  return (
    <div className="board-agentic-enhance__diff-row">
      <dt>{label}</dt>
      <dd>
        <div className="board-agentic-enhance__diff-value">
          <span>Current</span>
          <ul>{current.map((value) => <li key={value}>{value}</li>)}</ul>
        </div>
        <div className="board-agentic-enhance__diff-value">
          <span>Proposed</span>
          <ul>{proposed.map((value) => <li key={value}>{value}</li>)}</ul>
        </div>
        {removed.length > 0 ? (
          <p className="board-agentic-enhance__diff-delta">Removed: {removed.join(" · ")}</p>
        ) : null}
        {added.length > 0 ? (
          <p className="board-agentic-enhance__diff-delta">Added: {added.join(" · ")}</p>
        ) : null}
      </dd>
    </div>
  );
}

function proposalPatchRows(card: Card, patch: Record<string, unknown> | null) {
  if (!patch) return null;
  const currentDependencies = card.dependencies ?? [];
  const proposedDependencies = hasField(patch, "dependencies")
    ? patch.dependencies
    : currentDependencies;
  return (
    <dl className="board-agentic-enhance__patch board-agentic-enhance__diff">
      {hasField(patch, "title") ? (
        <ProposalDiffRow label="Task title" current={[card.title]} proposed={[displayValue(patch.title)]} />
      ) : null}
      {hasField(patch, "notes") ? (
        <ProposalDiffRow
          label="Task prose"
          current={[card.notes || "No task notes"]}
          proposed={[displayValue(patch.notes)]}
        />
      ) : null}
      {hasField(patch, "dependencies") ? (
        <ProposalDiffRow
          label="Dependencies"
          current={displayList(currentDependencies, dependencyLabel, "No dependencies")}
          proposed={displayList(patch.dependencies, dependencyLabel, "No dependencies")}
        />
      ) : null}
      {hasField(patch, "primaryBlockerId") ? (
        <ProposalDiffRow
          label="Primary blocker"
          current={[primaryLabel(card.primaryBlockerId, currentDependencies)]}
          proposed={[primaryLabel(patch.primaryBlockerId, proposedDependencies)]}
        />
      ) : null}
      {hasField(patch, "primaryBlockerPinned") ? (
        <ProposalDiffRow
          label="Primary blocker pin"
          current={[card.primaryBlockerPinned ? "Pinned" : "Not pinned"]}
          proposed={[patch.primaryBlockerPinned === true ? "Pinned" : patch.primaryBlockerPinned === false ? "Not pinned" : `Invalid pin: ${displayValue(patch.primaryBlockerPinned)}`]}
        />
      ) : null}
      {hasField(patch, "nextStep") ? (
        <ProposalDiffRow
          label="Next step"
          current={[nextStepLabel(card.nextStep)]}
          proposed={[nextStepLabel(patch.nextStep)]}
        />
      ) : null}
      {hasField(patch, "links") ? (
        <ProposalDiffRow
          label="References"
          current={displayList(card.links, displayValue, "No references")}
          proposed={displayList(patch.links, displayValue, "No references")}
        />
      ) : null}
      {hasField(patch, "github") ? (
        <ProposalDiffRow
          label="GitHub references"
          current={displayList(card.github, githubLinkLabel, "No GitHub references")}
          proposed={displayList(patch.github, githubLinkLabel, "No GitHub references")}
        />
      ) : null}
    </dl>
  );
}

function BoardAgenticEnhanceSection({ card, onCardReplaced }: BoardAgenticEnhanceProps) {
  const enabled = caveAgenticRecommendations();
  const { announce } = useAnnouncer();
  const [open, setOpen] = useState(false);
  const [activeMutation, setActiveMutation] = useState<{
    action: BoardAgenticAction;
    proposalId?: string;
  } | null>(null);
  const [proposalErrors, setProposalErrors] = useState<Record<string, string>>({});
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [staleProposalIds, setStaleProposalIds] = useState<ReadonlySet<string>>(new Set());
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const previousOpenRef = useRef(open);
  const mutationSequenceRef = useRef(0);
  const currentCardIdRef = useRef(card.id);
  useEffect(() => {
    currentCardIdRef.current = card.id;
  }, [card.id]);
  const proposals = card.agenticEnhance?.proposals ?? [];
  const mutationBusy = activeMutation !== null;

  useEffect(() => {
    const wasOpen = previousOpenRef.current;
    previousOpenRef.current = open;
    if (open && !wasOpen) {
      const frame = requestAnimationFrame(() => panelRef.current?.focus());
      return () => cancelAnimationFrame(frame);
    }
    if (!open && wasOpen) triggerRef.current?.focus();
  }, [open]);

  useEffect(() => {
    setProposalErrors({});
    setGenerationError(null);
    setStaleProposalIds(new Set());
  }, [card.id, card.updatedAt]);

  if (!enabled) return null;

  const mutate = async (
    action: BoardAgenticAction,
    proposal?: BoardAgenticProposal,
  ) => {
    if (mutationBusy || (action !== "generate" && !proposal)) return;
    const sequence = mutationSequenceRef.current + 1;
    mutationSequenceRef.current = sequence;
    const requestCardId = card.id;
    setActiveMutation({ action, proposalId: proposal?.id });
    if (proposal) {
      setProposalErrors((current) => {
        const next = { ...current };
        delete next[proposal.id];
        return next;
      });
    } else {
      setGenerationError(null);
    }
    const payload = action === "generate"
      ? {
          intent: "generate",
          familiarId: card.familiarId ?? undefined,
          model: card.modelOverride ?? undefined,
        }
      : {
          intent: "board-agentic-enhance",
          action,
          proposalId: proposal?.id,
          contextFingerprint: proposal?.context.fingerprint,
        };
    const result = await postBoardEnhanceRequest(card, payload);
    if (
      sequence === mutationSequenceRef.current
      && requestCardId === currentCardIdRef.current
    ) {
      if (!result.ok) {
        const message = !result.network && result.code === AGY_SURFACE_UNAVAILABLE && result.error
          ? result.error
          : action === "generate"
          ? !result.network && result.error === "stale_context"
            ? "The task changed before recommendations could be generated. Try Enhance again."
            : "Recommendations could not be generated. Try Enhance again."
          : !result.network && result.error === "stale_context"
            ? "This proposal is out of date. Refresh the card before applying it."
            : "This proposal could not be updated. Try again.";
        if (proposal) {
          setProposalErrors((current) => ({ ...current, [proposal.id]: message }));
          if (!result.network && result.error === "stale_context") {
            setStaleProposalIds((current) => new Set([...current, proposal.id]));
          }
        } else {
          setGenerationError(message);
        }
        announce(message);
      } else {
        onCardReplaced(result.card);
        if (action === "generate") setOpen(true);
        const label = action === "generate"
          ? result.card.agenticEnhance?.proposals.length
            ? "Recommendations are ready to review."
            : "No grounded recommendations are available yet."
          : action === "apply"
          ? "Applied proposal."
          : action === "dismiss"
            ? "Dismissed proposal."
            : "Reverted normalization.";
        announce(label);
      }
    }
    if (sequence === mutationSequenceRef.current) setActiveMutation(null);
  };

  return (
    <section className="board-agentic-enhance" aria-labelledby="board-agentic-enhance-heading">
      <header className="board-agentic-enhance__header">
        <div>
          <p className="board-agentic-enhance__eyebrow">Governed Enhance</p>
          <h3 id="board-agentic-enhance-heading">Recommendations</h3>
          <p>Review task prose and orchestration changes before they affect this task.</p>
        </div>
        <div className="board-agentic-enhance__header-actions" aria-label="Enhance actions">
          <Button
            variant="primary"
            size="sm"
            className="focus-ring"
            loading={activeMutation?.action === "generate"}
            disabled={mutationBusy}
            onClick={() => {
              setOpen(true);
              void mutate("generate");
            }}
          >
            {proposals.length === 0 ? "Generate recommendations" : "Regenerate recommendations"}
          </Button>
          <Button
            ref={triggerRef}
            variant="secondary"
            size="sm"
            className="focus-ring"
            aria-expanded={open}
            aria-controls="board-agentic-enhance-panel"
            disabled={mutationBusy}
            onClick={() => setOpen((current) => !current)}
          >
            {open ? "Close enhancements" : "Review enhancements"}
          </Button>
        </div>
      </header>

      {open ? (
        <section
          id="board-agentic-enhance-panel"
          ref={panelRef}
          className="board-agentic-enhance__panel focus-ring"
          role="region"
          aria-label="Enhance recommendations"
          tabIndex={-1}
        >
          {generationError ? (
            <p className="board-agentic-enhance__errors" role="alert">{generationError}</p>
          ) : null}
          {proposals.length === 0 ? (
            <EmptyState
              compact
              headline="No recommendations yet"
              subtitle="Recommendations appear here after the task has grounded evidence to review."
              actions={(
                <Button
                  variant="secondary"
                  size="sm"
                  className="focus-ring"
                  loading={activeMutation?.action === "generate"}
                  disabled={mutationBusy}
                  onClick={() => void mutate("generate")}
                >
                  Generate recommendations
                </Button>
              )}
            />
          ) : (
            <div className="board-agentic-enhance__list">
              {proposals.map((proposal) => {
                const isBusy = activeMutation?.proposalId === proposal.id;
                const isStale = staleProposalIds.has(proposal.id);
                const isAuthorshipConflict = proposal.validation.errors.some(
                  (error) => error.code === "dependency_authorship" || error.code === "next_step_authorship",
                );
                const isApprovalBound = proposal.needsHuman;
                const canApply = proposal.state === "proposed" && !isStale;
                const canDismiss = (proposal.state === "proposed" || proposal.state === "blocked") && !isBusy;
                const canRevert = proposal.state === "auto-applied"
                  && proposal.recommendation.application.reversible
                  && !isStale;
                return (
                  <article
                    key={proposal.id}
                    className="board-agentic-enhance__proposal"
                    data-state={proposal.state}
                    aria-label={`Enhancement: ${proposal.id}`}
                  >
                    <header className="board-agentic-enhance__proposal-header">
                      <span className="board-agentic-enhance__state">{proposalStateLabel(proposal.state)}</span>
                      <span className="board-agentic-enhance__rank">Task recommendation</span>
                    </header>

                    {proposalPatchRows(card, proposalDisplayPatch(proposal))}

                    <Disclosure className="board-agentic-enhance__details" summary="Why this?" preview={disclosureCount(proposal.recommendation.rankReasons.length + 1, "reason")}>
                      <DisclosureSection>
                        <p>{proposal.recommendation.rationale}</p>
                        {proposal.recommendation.rankReasons.length > 0 ? (
                          <DisclosureList>
                            {proposal.recommendation.rankReasons.map((reason) => <li key={reason}>{reason}</li>)}
                          </DisclosureList>
                        ) : null}
                      </DisclosureSection>
                    </Disclosure>

                    <div className="board-agentic-enhance__evidence" aria-label="Evidence">
                      <span>Evidence</span>
                      <div>
                        {(proposal.evidence.length > 0 ? proposal.evidence : proposal.recommendation.evidenceRefs).map((evidence) => (
                          <span key={`${evidence.kind}:${evidence.id}`} className="ui-pill">
                            {evidence.kind}: {evidence.label}
                          </span>
                        ))}
                      </div>
                    </div>

                    {isAuthorshipConflict ? (
                      <p className="board-agentic-enhance__authorship" role="alert">
                        <strong>Human authorship conflict</strong> — this proposal will not replace a human-authored task field.
                      </p>
                    ) : null}
                    {isApprovalBound ? (
                      <p className="board-agentic-enhance__approval" role="status">
                        Approval required. Enhance does not dispatch or transition this task.
                      </p>
                    ) : null}
                    {proposal.validation.errors.length > 0 ? (
                      <ul className="board-agentic-enhance__errors" aria-label="Proposal blockers">
                        {proposal.validation.errors.map((error) => <li key={`${error.code}:${error.message}`}>{error.message}</li>)}
                      </ul>
                    ) : null}
                    {proposal.validation.checks.length > 0 ? (
                      <Disclosure className="board-agentic-enhance__details" summary="Verification details" preview={proposal.validation.checks.length}>
                        <DisclosureList>
                          {proposal.validation.checks.map((check) => (
                            <li key={check.id}>{check.state} — {check.detail}</li>
                          ))}
                        </DisclosureList>
                      </Disclosure>
                    ) : null}
                    {proposalErrors[proposal.id] ? (
                      <p className="board-agentic-enhance__errors" role="alert">{proposalErrors[proposal.id]}</p>
                    ) : null}

                    <footer className="board-agentic-enhance__actions">
                      <Button
                        variant="primary"
                        size="sm"
                        className="focus-ring"
                        loading={isBusy && proposal.state === "proposed"}
                        disabled={!canApply || mutationBusy}
                        onClick={() => void mutate("apply", proposal)}
                      >
                        Apply proposal
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="focus-ring"
                        disabled={!canDismiss || mutationBusy}
                        onClick={() => void mutate("dismiss", proposal)}
                      >
                        Dismiss proposal
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="focus-ring"
                        loading={isBusy && proposal.state === "auto-applied"}
                        disabled={!canRevert || mutationBusy}
                        onClick={() => void mutate("revert", proposal)}
                      >
                        Revert normalization
                      </Button>
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : null}
    </section>
  );
}


export function BoardInspector({ card: listCard, familiars, sessions, projects, onClose, onPatch, onMoveStatus, onDelete, onCardReplaced: replaceListCard, onOpenTaskWork, onOpenUrl, chatLinking = false, chatLinkError, onUseHarnessFix, onConfirmFolder, confirmingFolder = false }: Props) {
  // The board list leaves out Enhance proposal history (#5690), so the
  // inspector loads its card in full and refreshes it whenever the card
  // changes. Mutation responses carry the full card and update it directly,
  // so a lean list poll never blanks the proposals already on screen.
  const [loadedEnhance, setLoadedEnhance] = useState<BoardAgenticEnhanceState | null>(
    listCard.agenticEnhance ?? null,
  );
  const cardId = listCard.id;
  const cardUpdatedAt = listCard.updatedAt;
  // Every write to loadedEnhance takes a new sequence number; a load applies
  // only if nothing newer (a later load or a mutation response) landed while
  // it was in flight, and never after its effect was cleaned up.
  const enhanceSeqRef = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    const seq = ++enhanceSeqRef.current;
    void fetch(`/api/board/${encodeURIComponent(cardId)}`, { cache: "no-store", signal: controller.signal })
      .then((res) => res.json())
      .then((json: { ok?: boolean; card?: Card }) => {
        if (controller.signal.aborted || seq !== enhanceSeqRef.current) return;
        if (json?.ok && json.card?.id === cardId) setLoadedEnhance(json.card.agenticEnhance ?? null);
      })
      .catch(() => {
        /* the list card still renders; proposals stay as last known */
      });
    return () => controller.abort();
  }, [cardId, cardUpdatedAt]);
  const card = withAgenticEnhance(listCard, loadedEnhance);
  const onCardReplaced = (next: Card) => {
    if (next.id === cardId) {
      enhanceSeqRef.current += 1;
      setLoadedEnhance(next.agenticEnhance ?? null);
    }
    replaceListCard(next);
  };
  const dtPrefs = useDateTimePrefs();
  const [closing, setClosing] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState<CardLifecycle | null>(null);
  const [lifecycleErr, setLifecycleErr] = useState<string | null>(null);
  // The Lifecycle section (state machine moves + created/updated stamps) is
  // power-user/debug info that confuses most people, so it's collapsed by
  // default — the badge summary still shows in the header chip; expand only
  // when you actually need to dispatch/cancel or read the timestamps.
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  // Fleet buttons stay hidden unless OMNIGENT_TOKEN is set up in the user's Vault (cave-cfvv).
  const fleetEnabled = useFleetTokenEnabled();

  const session = sessions.find((s) => s.id === card.sessionId) ?? null;
  const moves = NEXT_MOVES[card.lifecycle] ?? [];
  const approvalBound = card.nextStep?.requiresApproval === true
    || (
      caveAgenticRecommendations()
      && (card.agenticEnhance?.proposals.some(
        (proposal) => proposal.state !== "dismissed" && proposal.state !== "reverted" && proposal.needsHuman,
      ) ?? false)
    );
  const availableMoves = approvalBound
    ? moves.filter((move) => move.to !== "dispatched")
    : moves;
  const currentFamiliar = familiars.find((f) => f.id === card.familiarId) ?? null;
  const modelHarness = canonicalHarnessId(
    currentFamiliar?.harness ?? currentFamiliar?.defaultHarness ?? "",
  );
  const runtimeModelInventory = useRuntimeModelInventory(modelHarness, currentFamiliar?.id ?? null);
  const runtimeModelOptions = runtimeModelInventory.models;
  const allowCustomModel = runtimeModelInventory.allowCustom;
  const [modelCustomMode, setModelCustomMode] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState(card.modelOverride ?? "");
  const taskModelIsCustom = Boolean(
    card.modelOverride && !runtimeModelOptions.some((option) => option.id === card.modelOverride),
  );
  // OpenCode and Grok discover model catalogs asynchronously. Keep a custom
  // input mounted while it contains an unsaved edit, otherwise a late catalog
  // response can replace the input with a select and discard what was typed.
  const hasUnsavedCustomModelDraft = customModelDraft !== (card.modelOverride ?? "");
  // Starting a task creates its session from the persisted card. Keep a model
  // save queue in flight until it settles so selecting a model and immediately
  // pressing Start work cannot create the session with the prior default. The
  // queue also preserves intent when an input blur and a familiar change fire
  // back-to-back: the familiar's clearing patch must win over the old custom id.
  const pendingModelSaveRef = useRef<Promise<boolean> | null>(null);
  const taskModelPatch = (modelOverride: string | null): CardPatch => ({
    modelOverride,
    modelOverrideHarness: modelOverride ? modelHarness || null : null,
  });
  const persistTaskModelPatch = (patch: CardPatch) => {
    const previous = pendingModelSaveRef.current ?? Promise.resolve(true);
    const pending = previous
      .catch(() => false)
      .then(() => Promise.resolve(onPatch(card.id, patch)))
      .then((saved) => saved !== false)
      .catch(() => false);
    pendingModelSaveRef.current = pending;
    void pending.finally(() => {
      if (pendingModelSaveRef.current === pending) pendingModelSaveRef.current = null;
    });
  };
  const openTaskWorkAfterModelSave = async () => {
    const saved = await (pendingModelSaveRef.current ?? Promise.resolve(true));
    if (saved) await onOpenTaskWork?.(card.id);
  };
  useEffect(() => {
    setCustomModelDraft(card.modelOverride ?? "");
  }, [card.modelOverride]);
  const taskModelOptions = [
    { value: "", label: "Familiar default" },
    ...(taskModelIsCustom && card.modelOverride && !allowCustomModel
      ? [{
          value: card.modelOverride,
          label: `${card.modelOverride} (not offered)`,
          disabled: true,
        }]
      : []),
    ...runtimeModelOptions.map((option) => ({ value: option.id, label: option.label })),
    ...(allowCustomModel && runtimeModelOptions.length > 0
      ? [{ value: "__custom__", label: "Custom…" }]
      : []),
  ];
  const resolvedFamiliarList = useResolvedFamiliars(currentFamiliar ? [currentFamiliar] : [], { includeArchived: true });
  const resolvedFamiliar = resolvedFamiliarList[0] ?? null;
  const {
    familiars: eligibleFamiliars,
    loading: eligibleFamiliarsLoading,
    loadedSuccessfully: eligibleFamiliarsLoaded,
  } = useProjectFamiliars({ projectId: card.projectId ?? null });
  // Cards can already have a familiar before their project is chosen (for
  // example after an inline familiar assignment). In that direction, only
  // expose projects the familiar can actually use for session launch.
  const {
    projects: accessibleProjects,
    loading: accessibleProjectsLoading,
    loadedSuccessfully: accessibleProjectsLoaded,
  } = useProjects({ familiarId: card.familiarId, enabled: Boolean(card.familiarId) });
  const projectPickerReady = !card.familiarId || (accessibleProjectsLoaded && !accessibleProjectsLoading);
  const projectOptions = !card.familiarId
    ? [
        { value: "", label: "No project" },
        ...projects.map((project) => ({ value: project.id, label: project.name })),
      ]
    : accessibleProjectsLoading
      ? [{ value: "", label: "Loading accessible projects…", disabled: true }]
      : !accessibleProjectsLoaded
        ? [{ value: "", label: "Could not load accessible projects", disabled: true }]
        : [
            { value: "", label: "No project" },
            ...accessibleProjects.map((project) => ({ value: project.id, label: project.name })),
          ];

  // Preserve an assignment that remains authorized, but fail closed if a
  // project edit makes the card's familiar ineligible for its task launch.
  useEffect(() => {
    if (!card.projectId || !card.familiarId || !eligibleFamiliarsLoaded) return;
    if (!eligibleFamiliars.some((familiar) => familiar.id === card.familiarId)) {
      // A linked session belongs to the prior familiar/project context. Keep
      // it from being reopened after the task is reassigned to an authorized
      // familiar, which can use a different runtime or harness.
      onPatch(card.id, { familiarId: null, sessionId: null });
    }
  }, [card.familiarId, card.id, card.projectId, eligibleFamiliars, eligibleFamiliarsLoaded, onPatch]);

  const familiarPickerReady = !card.projectId || (eligibleFamiliarsLoaded && !eligibleFamiliarsLoading);
  const familiarOptions = !card.projectId
    ? [
        { value: "", label: "Unassigned" },
        ...familiars.map((familiar) => ({ value: familiar.id, label: familiar.display_name })),
      ]
    : eligibleFamiliarsLoading
      ? [{ value: "", label: "Loading authorized familiars…", disabled: true }]
      : !eligibleFamiliarsLoaded
        ? [{ value: "", label: "Could not load authorized familiars", disabled: true }]
        : [
            { value: "", label: "Unassigned" },
            ...eligibleFamiliars.map((familiar) => ({ value: familiar.id, label: familiar.display_name })),
          ];

  const close = () => { setClosing(true); setTimeout(onClose, 180); };

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(!closing, dialogRef, { onEscape: close });

  const addLabel = () => {
    const l = newLabel.trim();
    if (!l || card.labels.includes(l)) return;
    onPatch(card.id, { ops: { labelOps: [{ op: "add", value: l }] } });
    setNewLabel("");
  };

  const doLifecycle = async (to: CardLifecycle, retry?: boolean) => {
    setLifecycleBusy(to); setLifecycleErr(null);
    const result = await postBoardLifecycleRequest(card.id, to, retry);
    if (!result.ok) {
      setLifecycleErr(result.error);
    } else {
      publishBoardChanged();
      onCardReplaced(result.card);
    }
    setLifecycleBusy(null);
  };

  if (typeof document === "undefined") return null;

  // Portal to <body> so the drawer's `position: fixed` resolves against the
  // viewport, NOT the `.cave-mode-fade` mode wrapper. That wrapper retains a
  // transform from its `cave-mode-in … both` animation, which silently makes
  // it the containing block for fixed descendants — so an inline drawer
  // anchored its `right:0`/`width:480px` to the (narrower, inset) detail panel
  // instead of the window. Symptoms: a right-edge gap on desktop and left-
  // clipped content on narrow viewports. Mirrors the ui/Modal portal pattern.
  const referenceUrls = new Set([
    ...(card.links ?? []),
    ...(card.github ?? []).map(item => item.url),
    ...(card.asana ?? []).map(item => item.url),
  ]);
  const fileCount = card.attachments?.length ?? 0;
  const referenceSummary = [
    referenceUrls.size > 0 && disclosureCount(referenceUrls.size, "link"),
    fileCount > 0 && disclosureCount(fileCount, "file"),
  ].filter(Boolean).join(" · ");

  return createPortal(
    <>
      <div className="board-drawer-backdrop" onClick={close} />
      <div ref={dialogRef} className={`board-drawer${closing ? " board-drawer--closing" : ""}`} role="dialog" aria-modal aria-label="Card inspector" tabIndex={-1}>
        <div className="board-drawer-header">
          <label className="board-drawer-title-block">
            <span className="board-drawer-field-label">Task details</span>
            <CovenInput
              density="compact" className="board-drawer-title-input"
              defaultValue={card.title}
              aria-label="Card title"
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
              }}
              onBlur={(e) => {
                const next = e.target.value.trim();
                if (next && next !== card.title) onPatch(card.id, { title: next });
                else e.target.value = card.title;
              }}
            />
          </label>
          <CovenButton variant="ghost" density="compact" size="icon" type="button" className="board-drawer-close" onClick={close} aria-label="Close">
            <Icon name="ph:x-bold" width={12} />
          </CovenButton>
        </div>

        <div className="board-drawer-body">
          <div className="board-drawer-field">
            <div className="board-drawer-field-label">Conversation</div>
            {session && !chatLinkError ? (
              <div className="board-drawer-chat-linked-row">
                <CovenButton variant="ghost" density="compact"
                  type="button"
                  className="board-drawer-chat-card board-drawer-chat-card--linked"
                  onClick={() => void onOpenTaskWork?.(card.id)}
                >
                  <span className="board-drawer-chat-icon" aria-hidden>
                    <Icon name="ph:chat-circle-dots" width={14} />
                  </span>
                  <span className="board-drawer-chat-body">
                    <span className="board-drawer-chat-title">{session.title && session.title !== card.title ? session.title : "Open conversation"}</span>
                    {/* cave-32ks: live session state — dot + word — so the
                        drawer answers "is the familiar on it?" at a glance. */}
                    <span className="board-drawer-chat-desc">
                      <span
                        className={`board-drawer-chat-status-dot board-drawer-chat-status-dot--${sessionStatusTone(session.status)}`}
                        aria-hidden
                      />
                      {sessionStatusWord(session.status)}
                    </span>
                  </span>
                  <Icon name="ph:arrow-right-bold" width={12} className="board-drawer-chat-trail" />
                </CovenButton>
                <CovenButton variant="ghost" density="compact"
                  type="button"
                  className="board-drawer-chat-unlink"
                  title="Unlink work session"
                  aria-label="Unlink work session"
                  onClick={() => onPatch(card.id, { sessionId: null })}
                >
                  <Icon name="ph:x" width={13} />
                </CovenButton>
              </div>
            ) : (
              <div className="board-drawer-chat-card board-drawer-chat-card--empty">
                <span className="board-drawer-chat-icon board-drawer-chat-icon--empty" aria-hidden>
                  <Icon name="ph:chat-circle-dots" width={14} />
                </span>
                <span className="board-drawer-chat-body">
                  <span className="board-drawer-chat-title">
                    {chatLinkError ? "Couldn't start work" : "No work session"}
                  </span>
                  <span className="board-drawer-chat-desc">
                    {chatLinkError
                      ? chatLinkError
                      : "Start focused work with this task's familiar."}
                  </span>
                  {(() => {
                    const failure =
                      chatLinkError && onUseHarnessFix ? parseHarnessFailure(chatLinkError) : null;
                    return failure ? (
                      <HarnessFixActions
                        failure={failure}
                        busy={chatLinking}
                        onUseHarness={onUseHarnessFix}
                        className="mt-1"
                      />
                    ) : null;
                  })()}
                  {chatLinkError && onConfirmFolder ? (
                    <Button
                      variant="secondary"
                      size="xs"
                      leadingIcon="ph:seal-check"
                      loading={confirmingFolder}
                      disabled={chatLinking}
                      className="mt-1 self-start"
                      onClick={() => void onConfirmFolder()}
                    >
                      Confirm folder
                    </Button>
                  ) : null}
                </span>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    className="board-drawer-chat-cta"
                    disabled={chatLinking}
                    title="Start work"
                    onClick={() => void openTaskWorkAfterModelSave()}
                  >
                    {chatLinking ? "Starting…" : chatLinkError ? "Retry" : "Start work"}
                    <Icon name="ph:arrow-right-bold" width={11} />
                  </button>
                  {fleetEnabled ? (
                    <button
                      type="button"
                      className="board-drawer-chat-cta"
                      title="Run on Omnigent fleet"
                      onClick={() => {
                        void launchBoardFleetRun(card.id, card.title, card.familiarId ?? undefined);
                      }}
                    >
                      Fleet
                      <Icon name="ph:desktop" width={11} />
                    </button>
                  ) : null}
                </div>
              </div>
            )}
          </div>

          <BoardGateReview key={card.id + card.updatedAt} card={card} onSaved={onCardReplaced}/>
          <div className="board-drawer-meta-card">
            <h3 className="board-drawer-section-title">Properties</h3>
            <div className="board-drawer-grid-2">
              <div className="board-drawer-field">
                <div className="board-drawer-field-label">Status</div>
                <div className="board-drawer-select-shell board-drawer-select-shell--with-leading">
                  <span className={`board-drawer-status-dot board-drawer-status-dot--${card.status}`} aria-hidden />
                  <StandardSelect<CardStatus>
                    label="Status"
                    className="board-drawer-field-select board-drawer-field-select--styled"
                    value={card.status}
                    onChange={(next) => onMoveStatus(card.id, next)}
                    options={STATUSES.map((s) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) }))}
                    showCaret={false}
                  />
                  <Icon name="ph:caret-up-down-bold" width={11} className="board-drawer-select-caret" />
                </div>
              </div>
              <div className="board-drawer-field">
                <div className="board-drawer-field-label">Priority</div>
                <div className="board-drawer-select-shell board-drawer-select-shell--with-leading">
                  <span className={`board-drawer-priority-flag board-drawer-priority-flag--${card.priority}`} aria-hidden />
                  <StandardSelect<CardPriority>
                    label="Priority"
                    className="board-drawer-field-select board-drawer-field-select--styled"
                    value={card.priority}
                    onChange={(next) => onPatch(card.id, { priority: next })}
                    options={PRIORITIES.map((p) => ({ value: p, label: p.charAt(0).toUpperCase() + p.slice(1) }))}
                    showCaret={false}
                  />
                  <Icon name="ph:caret-up-down-bold" width={11} className="board-drawer-select-caret" />
                </div>
              </div>
            </div>

            <div className="board-drawer-grid-2 board-drawer-assignment">
              <div className="board-drawer-field">
                <div className="board-drawer-field-label board-drawer-field-label--split">
                  <span>Project</span>
                  <button
                    type="button"
                    className="board-drawer-inline-link"
                    onClick={openProjectsSurface}
                    title="Open Projects"
                  >
                    <Icon name="ph:folder-open" width={11} />
                    Open Projects
                  </button>
                </div>
                <div className="board-drawer-select-shell board-drawer-select-shell--with-leading">
                  <span className="board-drawer-project-icon" aria-hidden>
                    <Icon name="ph:folder" width={12} className="text-[var(--text-muted)]" />
                  </span>
                  <StandardSelect
                    label="Project"
                    className="board-drawer-field-select board-drawer-field-select--styled"
                    value={projectPickerReady ? card.projectId ?? "" : ""}
                    onChange={(next) => {
                      const selectedProject = (card.familiarId ? accessibleProjects : projects)
                        .find((project) => project.id === next) ?? null;
                      // A familiar-first project list is server-scoped to that
                      // familiar's session-launch access, so keep the valid
                      // assignment. Its linked session may use another project.
                      onPatch(card.id, {
                        projectId: selectedProject?.id ?? null,
                        cwd: selectedProject?.root ?? null,
                        sessionId: null,
                      });
                    }}
                    options={projectOptions}
                    disabled={!projectPickerReady}
                    showCaret={false}
                  />
                  <Icon name="ph:caret-up-down-bold" width={11} className="board-drawer-select-caret" />
                </div>
                {projects.length === 0 ? (
                  <p className="board-drawer-field-hint">
                    No projects yet. Open Projects to add one, then choose it here.
                  </p>
                ) : null}
                {projects.length > 0 && !card.projectId && !card.cwd ? (
                  <p className="board-drawer-field-hint board-drawer-field-hint--nudge">
                    Choose a project to start work or open its linked session.
                  </p>
                ) : null}
              </div>

              <div className="board-drawer-field">
                <div className="board-drawer-field-label">Familiar</div>
                <div className="board-drawer-select-shell board-drawer-select-shell--with-leading">
                  <span className="board-drawer-familiar-avatar" aria-hidden>
                    {resolvedFamiliar ? (
                      <FamiliarAvatar familiar={resolvedFamiliar} size="sm" />
                    ) : (
                      <Icon name="ph:user" width={12} className="text-[var(--text-muted)]" />
                    )}
                  </span>
                  <StandardSelect
                    label="Familiar"
                    className="board-drawer-field-select board-drawer-field-select--styled"
                    value={familiarPickerReady ? card.familiarId ?? "" : ""}
                    onChange={(next) => {
                      setModelCustomMode(false);
                      // Rebinding changes the runtime context; its linked session and
                      // task-specific model cannot safely follow the new familiar.
                      persistTaskModelPatch({
                        familiarId: next || null,
                        sessionId: null,
                        ...taskModelPatch(null),
                      });
                    }}
                    options={familiarOptions}
                    disabled={!familiarPickerReady}
                    showCaret={false}
                  />
                  <Icon name="ph:caret-up-down-bold" width={11} className="board-drawer-select-caret" />
                </div>
              </div>
            </div>
          </div>

          <BoardAgenticEnhanceSection card={card} onCardReplaced={onCardReplaced} />

          <StepsSection card={card} onPatch={onPatch} />

          <div className="board-drawer-field">
            <div className="board-drawer-field-label"><Icon name="ph:note-bold" width={11} /> Notes</div>
            <CovenTextarea
              density="compact"
              aria-label="Notes"
              className="board-drawer-field-textarea"
              defaultValue={card.notes}
              placeholder="Add task notes…"
              onBlur={(e) => { if (e.target.value !== card.notes) onPatch(card.id, { notes: e.target.value }); }}
            />
          </div>

          <div className="board-drawer-field">
            <div className="board-drawer-field-label">
              <Icon name="ph:tag-bold" width={11} /> Labels
              {card.labels.length > 0 && <span className="board-drawer-count-pill">{card.labels.length}</span>}
            </div>
            {card.labels.length > 0 && (
              <div className="board-label-chips [margin-bottom:var(--space-2)]!">
                {card.labels.map((l) => (
                  <span key={l} className="board-label-chip">
                    {l}
                    <button type="button" className="board-label-chip-remove"
                      onClick={() => onPatch(card.id, { ops: { labelOps: [{ op: "remove", value: l }] } })}
                      aria-label={`Remove ${l}`}>
                      <Icon name="ph:x-bold" width={8} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="[display:flex]! [gap:6px]!">
              <CovenInput density="compact" aria-label="Add label" className="board-drawer-field-input flex-1" placeholder="Add label…"
                value={newLabel} onChange={(e) => setNewLabel(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLabel(); } }} />
              <CovenButton variant="outline" density="compact" type="button" onClick={addLabel} disabled={!newLabel.trim()}>
                <Icon name="ph:plus-bold" width={11} /> Add
              </CovenButton>
            </div>
          </div>

          <section className="board-drawer-meta-card" aria-label="Schedule">
            <h3 className="board-drawer-section-title">Schedule</h3>
            <div className="board-drawer-grid-2">
              <div className="board-drawer-field">
                <div className="board-drawer-field-label">Start date</div>
                <CovenInput
                  density="compact"
                  aria-label="Start date"
                  className="board-drawer-field-input"
                  type="date"
                  value={card.startDate ?? ""}
                  onChange={(e) => onPatch(card.id, { startDate: e.target.value || null })}
                />
              </div>
              <div className="board-drawer-field">
                <div className="board-drawer-field-label">End date</div>
                <CovenInput
                  density="compact"
                  aria-label="End date"
                  className="board-drawer-field-input"
                  type="date"
                  value={card.endDate ?? ""}
                  onChange={(e) => onPatch(card.id, { endDate: e.target.value || null })}
                />
              </div>
            </div>
          </section>

          <Disclosure summary="Links and files" preview={referenceSummary || "None"} defaultOpen={Boolean(referenceSummary)}>
            <DisclosureSection>
              <div className="board-drawer-reference-list">
                <LinksSection card={card} onPatch={onPatch} onOpenUrl={onOpenUrl} />

                <GitHubAttachSection card={card} familiars={familiars} onPatch={onPatch} onOpenUrl={onOpenUrl} />

                <AsanaAttachSection card={card} onPatch={onPatch} onOpenUrl={onOpenUrl} />

                <AttachmentsSection card={card} onPatch={onPatch} />
              </div>
            </DisclosureSection>
          </Disclosure>

          <Disclosure summary="Runtime model" preview={card.modelOverride || "Familiar default"}>
            <DisclosureSection>
              <div className="board-drawer-field">
                <div className="board-drawer-field-label">Model · {inventoryProvenanceLabel(runtimeModelInventory.provenance, runtimeModelInventory.loading)}</div>
                {runtimeModelInventory.loading ? (
                  <p className="board-drawer-field-hint" role="status">Loading model inventory…</p>
                ) : (runtimeModelOptions.length > 0 || (taskModelIsCustom && !allowCustomModel)) &&
                  !modelCustomMode &&
                  (!taskModelIsCustom || !allowCustomModel) &&
                  (!hasUnsavedCustomModelDraft || !allowCustomModel) ? (
                  <div className="board-drawer-select-shell board-drawer-select-shell--with-leading">
                    <span className="board-drawer-project-icon" aria-hidden>
                      <Icon name="ph:brain" width={12} className="text-[var(--text-muted)]" />
                    </span>
                    <StandardSelect
                      label="Model"
                      className="board-drawer-field-select board-drawer-field-select--styled"
                      value={card.modelOverride ?? ""}
                      onChange={(next) => {
                        if (next === "__custom__") {
                          setModelCustomMode(true);
                          setCustomModelDraft("");
                          return;
                        }
                        persistTaskModelPatch(taskModelPatch(next || null));
                      }}
                      options={taskModelOptions}
                      disabled={!currentFamiliar || Boolean(card.sessionId)}
                      title={card.sessionId ? "Unlink work before changing the task model" : undefined}
                      showCaret={false}
                    />
                    <Icon name="ph:caret-up-down-bold" width={11} className="board-drawer-select-caret" />
                  </div>
                ) : allowCustomModel ? (
                  <CovenInput
                    density="compact"
                    aria-label="Custom model"
                    className="board-drawer-field-input"
                    value={customModelDraft}
                    onChange={(event) => setCustomModelDraft(event.target.value)}
                    onBlur={() => {
                      setModelCustomMode(false);
                      persistTaskModelPatch(taskModelPatch(customModelDraft || null));
                    }}
                    placeholder={currentFamiliar ? "provider/model (optional)" : "Assign a familiar first"}
                    disabled={!currentFamiliar || Boolean(card.sessionId)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                ) : (
                  <p className="board-drawer-field-hint" role="status">
                    No selectable models are available.
                  </p>
                )}
                <p className="board-drawer-field-hint">
                  {card.sessionId
                    ? "This task's linked work session keeps its current model."
                    : "Leave blank to use the familiar's configured default."}
                </p>
              </div>
            </DisclosureSection>
          </Disclosure>

          <div className="board-drawer-field">
            <div className="board-drawer-field-label [display:flex]! [align-items:center]! [justify-content:space-between]!">
              <span className="[display:inline-flex]! [align-items:center]! [gap:5px]!">
                Lifecycle
              </span>
              <CovenButton data-disclosure-trigger=""
                variant="outline"
                density="compact"
                type="button"
                onClick={() => setLifecycleOpen((v) => !v)}
                aria-expanded={lifecycleOpen}
                title={lifecycleOpen ? "Hide lifecycle details" : "Show lifecycle details"}
              >

                {lifecycleOpen ? "Hide" : "Show"}
              </CovenButton>
            </div>
            {lifecycleOpen && (
              <>
                <div className="board-drawer-lifecycle-card">
                  <div className="board-drawer-lifecycle-row">
                    <LifecycleBadge lifecycle={card.lifecycle} needsHuman={card.needsHuman} />
                    {card.lifecycle === "running" && <TimeoutBadge runningSince={card.runningSince} timeoutMs={card.timeoutMs} />}
                    {card.retryCount > 0 && (
                      <span className="board-drawer-count-pill" title={`Retried ${card.retryCount} of ${card.maxRetries} times`}>
                        retry {card.retryCount}/{card.maxRetries}
                      </span>
                    )}
                  </div>
                  {card.lifecycleReason ? (
                    <p style={{ margin: 0, fontSize: 10.5, overflowWrap: "anywhere", color: card.lifecycle === "failed" ? "var(--color-danger)" : "var(--text-muted)" }}>
                      <span className="[margin-right:6px]! [font-size:var(--text-2xs)]! [text-transform:uppercase]! [letter-spacing:0.08em]! [color:var(--text-muted)]!">Reason</span>
                      {card.lifecycleReason}
                    </p>
                  ) : null}
                  {availableMoves.length > 0 && (
                    <div className="board-drawer-lifecycle-actions">
                      {availableMoves.map((m) => (
                        <button
                          key={`${m.to}-${m.retry}`}
                          type="button"
                          className={`board-drawer-lifecycle-action${m.retry ? " board-drawer-lifecycle-action--retry" : ""}${m.to === "cancelled" ? " board-drawer-lifecycle-action--danger" : ""}`}
                          disabled={lifecycleBusy !== null}
                          onClick={() => void doLifecycle(m.to, m.retry)}
                        >
                          {lifecycleBusy === m.to ? "…" : m.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {approvalBound ? (
                    <p className="board-drawer-field-hint board-drawer-field-hint--nudge">
                      Approval is required before dispatching this task.
                    </p>
                  ) : null}
                  {lifecycleErr && <p className="board-drawer-lifecycle-error">{lifecycleErr}</p>}
                </div>

                <div className="board-drawer-stamps">
                  <span><span className="board-drawer-stamp-label">Created</span> {`${formatDate(card.createdAt, dtPrefs, { year: true })} ${formatClock(card.createdAt, dtPrefs)}`}</span>
                  <span className="board-drawer-stamp-sep">·</span>
                  <span><span className="board-drawer-stamp-label">Updated</span> {`${formatDate(card.updatedAt, dtPrefs, { year: true })} ${formatClock(card.updatedAt, dtPrefs)}`}</span>
                  {card.lifecycleAt ? (
                    <>
                      <span className="board-drawer-stamp-sep">·</span>
                      <span><span className="board-drawer-stamp-label">State since</span> {`${formatDate(card.lifecycleAt, dtPrefs, { year: true })} ${formatClock(card.lifecycleAt, dtPrefs)}`}</span>
                    </>
                  ) : null}
                </div>
              </>
            )}
          </div>

          <BoardInspectorDebug card={card} />
        </div>

        <div className="board-drawer-footer">
          {deleteConfirm ? (
            <div className="board-drawer-confirm">
              <span className="board-drawer-confirm-text">Delete this card?</span>
              <CovenButton variant="outline" density="compact" type="button" onClick={() => setDeleteConfirm(false)}>Cancel</CovenButton>
              <CovenButton variant="destructive" density="compact" type="button"
                onClick={async () => { await onDelete(card.id); close(); }}>
                <Icon name="ph:trash" width={11} /> Delete
              </CovenButton>
            </div>
          ) : (
            <CovenButton variant="destructive-ghost" density="compact" type="button" onClick={() => setDeleteConfirm(true)}>
              <Icon name="ph:trash" width={11} /> Delete
            </CovenButton>
          )}
          <CovenButton variant="outline" density="compact" type="button" onClick={close}>Close</CovenButton>
        </div>
      </div>
    </>,
    document.body,
  );
}
function safeHref(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function formatLinkLabel(value: string): string {
  try {
    const url = new URL(value);
    return `${url.hostname}${url.pathname}`.replace(/\/$/, "");
  } catch {
    return value;
  }
}
