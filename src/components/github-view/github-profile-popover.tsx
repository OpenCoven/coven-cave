"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/lib/icon";
import { Button } from "@/components/ui/button";
import { useCopy } from "@/lib/use-copy";
import { useOutsidePress } from "@/lib/use-outside-press";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { openExternalUrl } from "@/lib/open-external";
import type { Card } from "@/lib/cave-board-types";
import type { GitHubPerson } from "./github-view-client";

export function LinkedTaskChip({
  card,
  familiar,
  onFocusCard,
}: {
  card: Card;
  familiar: { id: string; display_name: string } | null;
  onFocusCard?: (cardId: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onFocusCard?.(card.id);
      }}
      title={`${card.title}${familiar ? ` · ${familiar.display_name}` : ""}${card.sessionId ? " · chat linked" : ""}`}
      className="gh-task-chip"
    >
      <span
        className={`gh-task-chip-dot gh-task-chip-dot--${card.status}`}
        aria-hidden
      />
      <span className="gh-task-chip-title">{card.title}</span>
      {card.sessionId && (
        <Icon name="ph:chat-circle-dots" width={9} className="gh-task-chip-chat" />
      )}
    </button>
  );
}

/** A tiny copy-to-clipboard affordance for the issue number. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const { copied, copy } = useCopy(1200);
  return (
    <button
      type="button"
      className="gh-issue-copy"
      title={copied ? "Copied" : label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        copy(value);
      }}
    >
      <Icon name={copied ? "ph:check" : "ph:copy"} width={11} />
    </button>
  );
}

type UserProfile = {
  ok: true;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  htmlUrl: string | null;
  bio: string | null;
  company: string | null;
  location: string | null;
  blog: string | null;
  twitter: string | null;
  type: string;
  followers: number;
  following: number;
  publicRepos: number;
  createdAt: string | null;
};

type ProfileViewer = { open: (login: string, anchor: HTMLElement) => void };
const ProfileViewerContext = createContext<ProfileViewer | null>(null);
/** Real GitHub logins only — bot logins ("x[bot]") have no profile to open. */
const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

type ProfileState =
  | { status: "loading" }
  | { status: "ready"; profile: UserProfile }
  | { status: "error" };

/** Compact number for follower/repo counts (1200 → "1.2k"). */
function compactCount(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;
  return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, "")}k`;
}

// Session-lifetime profile cache: reopening a person's card is instant and
// doesn't respend the GitHub rate limit. Profiles change rarely enough that a
// page-load-scoped cache never going stale in practice is the right trade.
const profileCache = new Map<string, UserProfile>();

/**
 * Floating GitHub profile card. Anchored under the clicked chip, clamped to the
 * viewport, focus-trapped, and dismissed on Escape / outside click. Fetches the
 * public profile on open (cache-first); a since-closed selection's response is
 * dropped.
 */
function UserProfileCard({
  login,
  anchor,
  onClose,
}: {
  login: string;
  anchor: DOMRect;
  onClose: () => void;
}) {
  const [state, setState] = useState<ProfileState>({ status: "loading" });
  const cardRef = useRef<HTMLDivElement>(null);
  useFocusTrap(true, cardRef, { onEscape: onClose, focusFirst: false });

  useEffect(() => {
    const cached = profileCache.get(login);
    if (cached) {
      setState({ status: "ready", profile: cached });
      return;
    }
    const ctl = new AbortController();
    setState({ status: "loading" });
    fetch(`/api/github/user?login=${encodeURIComponent(login)}`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((data) => {
        if (ctl.signal.aborted) return;
        if (data?.ok) {
          const profile = data as UserProfile;
          profileCache.set(login, profile);
          setState({ status: "ready", profile });
        } else setState({ status: "error" });
      })
      .catch(() => { if (!ctl.signal.aborted) setState({ status: "error" }); });
    return () => ctl.abort();
  }, [login]);

  // Delay until the opening click has passed.
  useOutsidePress(cardRef, onClose, { target: "document", delayMs: 30 });

  // Clamp to the viewport: prefer opening just below the chip, flip up if it
  // would overflow the bottom, and keep a gutter from the right edge.
  const CARD_W = 288;
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - CARD_W - 8));
  const below = anchor.bottom + 6;
  const flipUp = below + 210 > window.innerHeight;
  const style: React.CSSProperties = flipUp
    ? { left, bottom: window.innerHeight - anchor.top + 6, width: CARD_W }
    : { left, top: below, width: CARD_W };

  const p = state.status === "ready" ? state.profile : null;

  return (
    <div
      ref={cardRef}
      role="dialog"
      aria-modal="true"
      aria-label={`GitHub profile for ${login}`}
      tabIndex={-1}
      className="gh-profile-card"
      style={style}
      onClick={(e) => e.stopPropagation()}
    >
      {state.status === "loading" ? (
        <div className="gh-profile-loading">Loading @{login}…</div>
      ) : state.status === "error" || !p ? (
        <div className="gh-profile-error">
          <p>Couldn’t load @{login}’s profile.</p>
          <Button
            variant="secondary"
            size="sm"
            leadingIcon="ph:arrow-square-out"
            onClick={() => openExternalUrl(`https://github.com/${login}`)}
          >
            Open on GitHub
          </Button>
        </div>
      ) : (
        <>
          <div className="gh-profile-head">
            {p.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.avatarUrl} alt="" className="gh-profile-avatar" width={48} height={48} />
            ) : (
              <span className="gh-profile-avatar gh-profile-avatar--fallback" aria-hidden>
                {p.login.slice(0, 1).toUpperCase()}
              </span>
            )}
            <div className="gh-profile-id">
              {p.name && <strong className="gh-profile-name">{p.name}</strong>}
              <span className="gh-profile-login">
                @{p.login}
                {p.type === "Organization" && <span className="gh-profile-type">org</span>}
              </span>
            </div>
          </div>

          {p.bio && <p className="gh-profile-bio">{p.bio}</p>}

          <div className="gh-profile-stats">
            <span><strong>{compactCount(p.followers)}</strong> followers</span>
            <span><strong>{compactCount(p.following)}</strong> following</span>
            <span><strong>{compactCount(p.publicRepos)}</strong> repos</span>
          </div>

          <div className="gh-profile-meta">
            {p.company && (
              <span title="Company"><Icon name="ph:users-three" width={12} />{p.company}</span>
            )}
            {p.location && (
              <span title="Location"><Icon name="ph:globe" width={12} />{p.location}</span>
            )}
            {p.blog && (
              <button
                type="button"
                className="gh-profile-link"
                title={p.blog}
                onClick={() => openExternalUrl(p.blog!)}
              >
                <Icon name="ph:link" width={12} />
                {p.blog.replace(/^https?:\/\//, "").replace(/\/$/, "")}
              </button>
            )}
            {p.twitter && (
              <button
                type="button"
                className="gh-profile-link"
                title={`@${p.twitter} on X`}
                onClick={() => openExternalUrl(`https://twitter.com/${p.twitter}`)}
              >
                <Icon name="ph:x-logo-bold" width={12} />@{p.twitter}
              </button>
            )}
          </div>

          <Button
            variant="secondary"
            size="sm"
            leadingIcon="ph:github-logo"
            onClick={() => openExternalUrl(p.htmlUrl ?? `https://github.com/${p.login}`)}
          >
            View full profile
          </Button>
        </>
      )}
    </div>
  );
}

/** Owns the single open profile card; children open it via {@link ProfileViewerContext}. */
export function GitHubProfileProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState<{ login: string; anchor: DOMRect } | null>(null);
  const viewer = useMemo<ProfileViewer>(
    () => ({
      open: (login, el) => setOpen({ login, anchor: el.getBoundingClientRect() }),
    }),
    [],
  );
  return (
    <ProfileViewerContext.Provider value={viewer}>
      {children}
      {/* Portal to <body> so the fixed-position card escapes the workspace's
          transformed content area — otherwise `position:fixed` resolves against
          that transformed ancestor and the card lands offset by the nav width. */}
      {open && typeof document !== "undefined" &&
        createPortal(
          <UserProfileCard login={open.login} anchor={open.anchor} onClose={() => setOpen(null)} />,
          document.body,
        )}
    </ProfileViewerContext.Provider>
  );
}

/**
 * GitHub person avatar + login. Falls back to a monogram when no avatar. When a
 * profile viewer is in context and the login is a real user (not a bot), the
 * chip becomes a button that opens the GitHub profile card.
 */
export function PersonChip({ person, prefix }: { person: GitHubPerson; prefix?: string }) {
  const viewer = useContext(ProfileViewerContext);
  const clickable = viewer != null && LOGIN_RE.test(person.login);
  const inner = (
    <>
      {person.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={person.avatarUrl} alt="" className="gh-person-avatar" width={16} height={16} />
      ) : (
        <span className="gh-person-avatar gh-person-avatar--fallback" aria-hidden>
          {person.login.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="gh-person-login">{prefix}{person.login}</span>
    </>
  );

  if (!clickable) {
    return <span className="gh-person">{inner}</span>;
  }
  return (
    <button
      type="button"
      className="gh-person gh-person--button"
      title={`View @${person.login}’s GitHub profile`}
      aria-label={`View @${person.login}’s GitHub profile`}
      onClick={(e) => {
        e.stopPropagation();
        viewer!.open(person.login, e.currentTarget);
      }}
    >
      {inner}
    </button>
  );
}
