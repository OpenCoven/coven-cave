"use client";

/**
 * RoleSurfaceHost — the generic renderer for registered Role Surfaces.
 *
 * The workspace hands it a surface id (parsed from the generic
 * `surface:<id>` mode) plus the shared context; the host looks the surface up
 * in the registry, applies its contributions (keyboard shortcuts, toolbar
 * actions, status indicators, notifications, commands) and renders it inside
 * the room chrome. The Cave shell never branches on a specific role — every
 * role-specific behavior lives behind this one component.
 *
 * Two gates decide whether the room opens, and the closed door names the one
 * that closed it: `src/lib/room-flags.ts` says whether this BUILD ships the
 * room at all, and role matching says whether this FAMILIAR holds it.
 */

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Component, createContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSurfaceExpanded } from "@/components/ui/surface-focus";

import { Icon, CAVE_ICON_SIZE } from "@/lib/icon";
import { OverflowMenu } from "@/components/ui/overflow-menu";
import { PopoverItem, PopoverSeparator } from "@/components/ui/popover";
import {
  getRoleSurface,
  matchesShortcutCombo,
  type RoleSurface,
  type RoleSurfaceContext,
  type RoleSurfaceContribution,
} from "@/lib/role-surfaces";
import { roomEnabledInBuild } from "@/lib/room-flags";
import { useRoleSurfaceStateSnapshot } from "@/lib/role-surface-state";

export const RoleSurfaceHeaderElement = createContext<HTMLElement | null>(null);

/** A broken surface must never take the shell down with it. */
class SurfaceErrorBoundary extends Component<
  { surfaceTitle: string; onLeave: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="role-surface-unavailable" role="alert">
          <Icon name="ph:warning" width={20} height={20} aria-hidden />
          <p>{this.props.surfaceTitle} couldn't finish loading. Return to the Cave and reopen the room to try again.</p>
          <CovenButton variant="outline" density="compact" type="button" className="focus-ring" onClick={this.props.onLeave}>
            Back to the Cave
          </CovenButton>
        </div>
      );
    }
    return this.props.children;
  }
}

function StatusDot({ tone }: { tone: "ok" | "busy" | "warn" | "muted" }) {
  return <span className={`role-surface-status-dot role-surface-status-dot--${tone}`} aria-hidden />;
}

export function RoleSurfaceHost({
  surfaceId,
  context,
  visibleSurfaces,
  rolesLoaded,
  headerTarget,
  contextPending = false,
  onLeave,
}: {
  surfaceId: string;
  headerTarget?: HTMLElement | null;
  context: RoleSurfaceContext | null;
  visibleSurfaces: readonly RoleSurface[];
  rolesLoaded: boolean;
  /** The familiars that give the room its context are still loading. */
  contextPending?: boolean;
  /** Navigate away when the room isn't available (wrong familiar, unknown id). */
  onLeave: () => void;
}) {
  const surface = getRoleSurface(surfaceId);
  const expanded = useSurfaceExpanded();
  const [headerElement, setHeaderElement] = useState<HTMLElement | null>(null);
  // A room this build doesn't ship is registered and role-matchable but never
  // reaches `visibleSurfaces`. Distinguish it so the closed door tells the
  // truth — "under construction" rather than "you lack the role".
  const shippedInBuild = surface != null && roomEnabledInBuild(surface.id);
  const available = surface != null && context != null && visibleSurfaces.some((s) => s.id === surface.id);
  const roleStateSnapshot = useRoleSurfaceStateSnapshot(
    context?.activeFamiliar.id ?? null,
    surface?.id ?? null,
  );

  const contributions: RoleSurfaceContribution | null = useMemo(() => {
    if (!surface || !context || !available) return null;
    try {
      return surface.getContributions?.(context) ?? null;
    } catch {
      return null;
    }
  }, [surface, context, available, roleStateSnapshot]);

  // Contributed keyboard shortcuts, active only while the room is open.
  const shortcutsRef = useRef(contributions?.keyboardShortcuts);
  shortcutsRef.current = contributions?.keyboardShortcuts;
  const contextRef = useRef(context);
  contextRef.current = context;
  useEffect(() => {
    if (!available) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;
      const ctx = contextRef.current;
      if (!ctx) return;
      for (const shortcut of shortcutsRef.current ?? []) {
        if (matchesShortcutCombo(e, shortcut.combo)) {
          e.preventDefault();
          shortcut.run(ctx);
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [available]);

  // Still loading, not missing (#5756): a slow familiars read showed "Choose a
  // familiar" with a way out, though a familiar was already active.
  if (!context && contextPending) {
    return (
      <div className="role-surface-unavailable" role="status" aria-busy="true">
        <p>Loading {surface?.title ?? "the room"}…</p>
      </div>
    );
  }

  if (!context) {
    return (
      <div className="role-surface-unavailable">
        <Icon name="ph:user-circle" width={22} height={22} aria-hidden />
        <p>Choose a familiar before entering a room.</p>
        <p className="role-surface-unavailable-hint">Each room is available through a familiar's roles.</p>
        <CovenButton variant="outline" density="compact" type="button" className="focus-ring" onClick={onLeave}>
          Back to the Cave
        </CovenButton>
      </div>
    );
  }

  if (!available) {
    // A build that doesn't ship the room is a settled fact — it needs no role
    // manifest to decide, so say so immediately rather than waiting on a load
    // that cannot change the answer.
    if (surface && !shippedInBuild) {
      return (
        <div className="role-surface-unavailable">
          <Icon name="ph:hammer" width={22} height={22} aria-hidden />
          <p>{surface.title} is still under construction and isn't part of this build.</p>
          <CovenButton variant="outline" density="compact" type="button" className="focus-ring" onClick={onLeave}>
            Back to the Cave
          </CovenButton>
        </div>
      );
    }
    // While role manifests are still loading, hold judgment quietly instead of
    // flashing "unavailable" for a room that's about to resolve.
    if (!rolesLoaded) return <div className="role-surface-unavailable" aria-busy="true" />;
    return (
      <div className="role-surface-unavailable">
        <Icon name="ph:door-open" width={22} height={22} aria-hidden />
        <p>
          {surface
            ? `${context.activeFamiliar.display_name} doesn't hold the ${surface.role} role, so this room stays closed.`
            : "This room doesn't exist."}
        </p>
        <CovenButton variant="outline" density="compact" type="button" className="focus-ring" onClick={onLeave}>
          Back to the Cave
        </CovenButton>
      </div>
    );
  }

  const notifications = contributions?.notifications ?? [];
  const statusIndicators = contributions?.statusIndicators ?? [];
  const toolbarActions = contributions?.toolbarActions ?? [];
  const commands = contributions?.commands ?? [];
  const directActions = toolbarActions.slice(0, 2);
  const overflowActions = toolbarActions.slice(2);

  const header = (
      <header ref={setHeaderElement} className="role-surface-header">
        <span
          className="role-surface-header-title"
          role="group"
          aria-label={`${surface.title}. ${surface.role} role. ${surface.description}`}
          title={`${surface.role} · ${surface.description}`}
        >
          <Icon name={surface.iconName} width={CAVE_ICON_SIZE.sidePanelNav} height={CAVE_ICON_SIZE.sidePanelNav} aria-hidden />
          <h2>{surface.title}</h2>
        </span>
        <span className="role-surface-header-status">
          {statusIndicators.map((indicator) => (
            <span
              key={indicator.id}
              className="role-surface-status"
              role="group"
              title={indicator.detail}
              aria-label={`${indicator.label}${indicator.detail ? `: ${indicator.detail}` : ""}`}
            >
              <StatusDot tone={indicator.tone} />
              {indicator.label}
            </span>
          ))}
        </span>
        <span className="role-surface-header-actions">
          {directActions.map((action) => (
            <CovenButton
              variant="outline"
              density="compact"
              key={action.id}
              type="button"
              className="focus-ring"
              title={action.title}
              aria-label={action.title}
              onClick={() => action.run(context)}
            >
              {action.iconName && <Icon name={action.iconName} width={14} height={14} aria-hidden />}
              {action.title}
            </CovenButton>
          ))}
          {(overflowActions.length > 0 || commands.length > 0) && (
            <OverflowMenu ariaLabel={`${surface.title} actions`}>
              {overflowActions.map((action) => (
                <PopoverItem
                  key={action.id}
                  icon={action.iconName}
                  title={action.title}
                  onSelect={() => action.run(context)}
                >
                  {action.title}
                </PopoverItem>
              ))}
              {overflowActions.length > 0 && commands.length > 0 ? <PopoverSeparator /> : null}
              {commands.map((command) => (
                <PopoverItem
                  key={command.id}
                  title={command.hint}
                  onSelect={() => command.run(context)}
                >
                  <span className="role-surface-overflow-label">
                    <span>{command.title}</span>
                    {command.hint && <span className="role-surface-overflow-hint">{command.hint}</span>}
                  </span>
                </PopoverItem>
              ))}
            </OverflowMenu>
          )}
        </span>
      </header>
  );
  return (
    <div className="role-surface-host" data-surface-id={surface.id}>
      {headerTarget && !expanded ? createPortal(header, headerTarget) : header}
      {notifications.length > 0 && (
        <div className="role-surface-notices">
          {notifications.map((notice) => (
            <p key={notice.id} className={`role-surface-notice role-surface-notice--${notice.level}`}>
              {notice.message}
            </p>
          ))}
        </div>
      )}
      <div className="role-surface-body">
        <SurfaceErrorBoundary
          key={`${surface.id}:${context.activeFamiliar.id}`}
          surfaceTitle={surface.title}
          onLeave={onLeave}
        >
          <RoleSurfaceHeaderElement.Provider value={headerElement}>{surface.render(context)}</RoleSurfaceHeaderElement.Provider>
        </SurfaceErrorBoundary>
      </div>
    </div>
  );
}
