"use client";

import { useEffect, useState } from "react";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Input as CovenInput } from "@opencoven/ui/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { SkeletonRows } from "@/components/ui/skeleton";
import { InlineAsanaPATSetup } from "@/components/asana-connect-inline";
import { Icon, type IconName } from "@/lib/icon";
import type { Familiar } from "@/lib/types";
import type { Card } from "@/lib/cave-board-types";
import type { CardPatch } from "@/lib/board-card-ops";
import { assignedDisclosure, isPartial, type AssignedSourcesMeta } from "@/lib/github-assigned-meta";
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
import { useIsCoarsePointer } from "@/lib/use-viewport";
import { openExternalUrl } from "@/lib/open-external";

const GITHUB_PAT_URL = "https://github.com/settings/tokens/new?scopes=read:user,read:org,repo,notifications&description=Cave+local";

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

export function GitHubAttachSection({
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
export function AsanaAttachSection({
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
