"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useState, type ReactNode } from "react";

/**
 * One h1 per page (#6781).
 *
 * The workspace shell names the active surface with a visually hidden h1
 * (axe page-has-heading-one, CHAT-D13-05). Memories, Routines and the Chats
 * list draw a visible h1 of their own, so a screen reader found two. Pages the
 * registry marks `heading: "surface"` let the surface claim the page heading
 * while its visible h1 is rendered; the shell drops its hidden copy for as
 * long as a claim is held, and puts it back the moment none is (the surface
 * is still loading, shows a view without its title, or failed and was
 * replaced by a boundary fallback).
 */
type ClaimPageHeading = () => () => void;

const PageHeadingClaimContext = createContext<ClaimPageHeading | null>(null);

export function WorkspacePageHeading({
  title,
  surfaceOwnsHeading,
  children,
}: {
  title: string;
  /** The registry's `heading === "surface"` for the active page. */
  surfaceOwnsHeading: boolean;
  children: ReactNode;
}) {
  const [claims, setClaims] = useState(0);
  const claim = useCallback<ClaimPageHeading>(() => {
    setClaims((count) => count + 1);
    return () => setClaims((count) => count - 1);
  }, []);

  return (
    <PageHeadingClaimContext.Provider value={surfaceOwnsHeading ? claim : null}>
      {surfaceOwnsHeading && claims > 0 ? null : <h1 className="sr-only">{title}</h1>}
      {children}
    </PageHeadingClaimContext.Provider>
  );
}

/**
 * Claim the page heading while `rendered` is true, i.e. while this surface's
 * own h1 is in the accessibility tree. Inert outside the workspace shell's
 * primary pane (split panes, standalone pages) and on pages the registry
 * leaves to the shell.
 */
export function useOwnPageHeading(rendered = true): void {
  const claim = useContext(PageHeadingClaimContext);
  useLayoutEffect(() => {
    if (!rendered || !claim) return;
    return claim();
  }, [claim, rendered]);
}
