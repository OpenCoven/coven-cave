"use client";
// Shared chrome for the two coven-threads decision surfaces (`/weaves`,
// `/proposals`): the 44px header that carries the breadcrumb and the single
// primary action, the surface banners, and the full-surface blocked state.
//
// Both surfaces are one flow — inspect a weave, decide the write it staged —
// so they share a header rather than each inventing a topbar. The header names
// where you are, offers exactly one way onward, and puts the number of writes
// waiting on you inside that action instead of in a separate counter.
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { buttonVariants } from "@opencoven/ui/components/ui/button";
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "@/lib/icon";
import type { StatusTrace, SurfaceBanner, SurfaceState } from "@/lib/weave-rail";
// Imported here rather than from globals.css so the sheet code-splits with the
// two routes that use it (#3264 pattern) — it is ~22 KB the root layout would
// otherwise carry on every page, and it pushed the root CSS over budget.
// Both surfaces mount this module, so one import covers them.
import "@/styles/globals/surface-weaves.css";

/** The Memories surface is the parent of both routes. */
export const MEMORIES_HREF = "/?mode=grimoire";

export function ThreadsHeader({
  surface,
  pendingCount,
  listCollapsed,
  onToggleList,
  actions,
  proposalsHref = "/proposals",
  weavesHref = "/weaves",
}: {
  surface: "weaves" | "proposals";
  /** Where Review proposals goes; Weaves carries its own state along (#6746). */
  proposalsHref?: string;
  /** Where the way back to Weaves goes, restoring the weave the operator left. */
  weavesHref?: string;
  /** null when the proposals queue could not be verified — no badge is shown. */
  pendingCount: number | null;
  /**
   * The header's list toggle. Weaves leaves both out: its rail carries the
   * toggle in its own title row, as Chat's inner rail does.
   */
  listCollapsed?: boolean;
  onToggleList?: () => void;
  actions?: ReactNode;
}) {
  // Named for this page's list, with a two-pane glyph, so it can't be read as
  // the app sidebar's toggle sitting just beside it.
  const listName = surface === "weaves" ? "weave list" : "proposal queue";
  const toggleLabel = listCollapsed ? `Show ${listName}` : `Hide ${listName}`;
  return (
    <header className={`wv-head${actions ? " wv-head--actions" : ""}`}>
      <div className="wv-head__lead">
        {onToggleList ? (
          <IconButton
            icon="ph:columns" size="md"
            onClick={onToggleList}
            aria-expanded={!listCollapsed}
            aria-label={toggleLabel}
            title={toggleLabel}
          />
        ) : null}
        <nav className="wv-crumbs" aria-label="Breadcrumb">
          <Link className="wv-crumb focus-ring" href={MEMORIES_HREF}>
            <Icon name="ph:arrow-left" aria-hidden />
            Memories
          </Link>
          <span className="wv-crumb-sep" aria-hidden>
            /
          </span>
          {surface === "weaves" ? (
            <span className="wv-crumb wv-crumb--current" aria-current="page">
              Weaves
            </span>
          ) : (
            <Link className="wv-crumb focus-ring" href={weavesHref}>
              Weaves
            </Link>
          )}
          {surface === "proposals" ? (
            <>
              <span className="wv-crumb-sep" aria-hidden>
                /
              </span>
              <span className="wv-crumb wv-crumb--current" aria-current="page">
                Proposals
              </span>
            </>
          ) : null}
        </nav>
      </div>
      {actions}
      {surface === "weaves" ? (
        <Link className={buttonVariants({ variant: "primary", density: "compact", className: "focus-ring" })} href={proposalsHref}>
          Review proposals
          {pendingCount !== null && pendingCount > 0 ? (
            <span className="wv-cta__badge">{pendingCount}</span>
          ) : null}
        </Link>
      ) : (
        <Link className={buttonVariants({ variant: "outline", density: "compact", className: "focus-ring" })} href={weavesHref}>
          <Icon name="ph:arrow-left" aria-hidden />
          Back to weaves
        </Link>
      )}
    </header>
  );
}

export function SurfaceBanners({ banners }: { banners: SurfaceBanner[] }) {
  return (
    <>
      {banners.map((banner) => (
        <p key={banner.kind} role="status" className="wv-banner workspace-notice-surface">
          <Icon name={banner.kind === "stale" ? "ph:clock-countdown" : "ph:flask"} aria-hidden />
          <span>{banner.message}</span>
        </p>
      ))}
    </>
  );
}

/**
 * Fail-closed full-surface state. It says what could not be verified, states
 * the rule (nothing is shown as healthy while the source is unverifiable), and
 * offers the two ways out — never a cached or guessed list behind it.
 */
export function BlockedSurface({
  state,
  title,
  rule,
  onRetry,
  children,
}: {
  state: Extract<SurfaceState<unknown>, { kind: "blocked" }>;
  title: string;
  rule: string;
  onRetry: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="wv-center">
      <div role="alert" className="wv-blocked">
        <span className="wv-blocked__title">
          <Icon name="ph:shield-slash" aria-hidden />
          {title}
        </span>
        <p className="wv-blocked__body">{state.message}</p>
        <p className="wv-blocked__rule">{rule}</p>
        <div className="wv-blocked__actions">
          <Button size="sm" variant="primary" leadingIcon="ph:arrows-clockwise" onClick={onRetry}>
            Retry
          </Button>
          {children}
        </div>
        {state.meta ? (
          <p className="wv-blocked__meta">
            last attempt {state.meta.observedAt} · adapter {state.meta.adapter} · cursor{" "}
            {state.meta.sourceCursor}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function SurfaceSkeleton({ split, label }: { split: boolean; label: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={split ? "wv-loading wv-loading--split" : "wv-loading"}
    >
      {split ? (
        <div className="wv-loading__rail">
          <span className="wv-loading__label">{label}</span>
          {[1, 2, 3, 4, 5, 6, 7].map((row) => (
            <span key={row} className="wv-sk wv-sk--row" />
          ))}
        </div>
      ) : null}
      <div className="wv-loading__pane">
        {split ? null : <span className="wv-loading__label">{label}</span>}
        {split ? (
          <>
            <span className="wv-sk wv-sk--title" />
            <span className="wv-sk wv-sk--block" />
            <span className="wv-sk wv-sk--row" />
            <span className="wv-sk wv-sk--row" />
          </>
        ) : (
          [1, 2, 3, 4].map((row) => <span key={row} className="wv-sk wv-sk--card" />)
        )}
      </div>
    </div>
  );
}

export function TraceDrawer({ trace, onClose }: { trace: StatusTrace; onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (document.activeElement instanceof HTMLElement && document.activeElement !== closeButton.current) {
      opener.current = document.activeElement;
    }
    closeButton.current?.focus();
  }, []);
  return (
    <aside aria-label="Trace to source" className="wv-trace">
      <div className="wv-trace__head">
        <span className="wv-trace__title">
          <Icon name="ph:path" aria-hidden />
          Trace to source
        </span>
        <IconButton
          ref={closeButton}
          icon="ph:x"
          size="md"
          onClick={() => {
            onClose();
            opener.current?.focus({ preventScroll: true });
          }}
          aria-label="Close trace"
        />
      </div>
      <ul className="wv-trace__list">
        {trace.evidence.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="wv-trace__src">
        cursor {trace.source.cursor} · observed {trace.source.observedAt} · adapter{" "}
        {trace.source.adapter}
      </p>
    </aside>
  );
}
