"use client";

/**
 * SidebarMinimal -- the one Cave sidebar.
 *
 * The familiar selector and New chat action lead into the coven strip (who
 * needs you, who is working), five daily rows with no heading, then Explore
 * and role-specific Rooms. While something needs you, one "now" card sits
 * above the footer. Dashboard and Settings sit in the footer.
 *
 * There is deliberately NO chat list here. The full thread list is docked in
 * the chat surface beside the conversation; carrying even a recent rollup here
 * as well put three chat lists on screen at once.
 *
 * There is no longer a Home/Chat section toggle. It duplicated the Home row
 * directly beneath it — both rendered active at once — and because it swapped
 * this component for the chat rail wholesale, the chat list was reachable only
 * from the Code room and every non-coding room only from Home (cave-fh9so).
 */

import React from "react";
import { ContextMenu } from "@/components/ui/context-menu";
import { PopoverItem } from "@/components/ui/popover";
import { SidebarRailHeader } from "@/components/sidebar-rail-header";
import { useRovingTabIndex } from "@/lib/use-roving-tabindex";
import { Icon, CAVE_ICON_SIZE } from "@/lib/icon";
import {
  PAGE_DRAG_MIME,
  emitPageDragStart,
  emitPageDragEnd,
  isSplittablePage,
} from "@/lib/page-drag";
import { sidebarRowState, type SidebarRowState } from "@/lib/sidebar-nav-state";
import { SidebarFooter } from "@/components/sidebar-footer";
import { SidebarSection } from "@/components/sidebar-section";
import { SidebarCovenStrip, SidebarNowCard } from "@/components/sidebar-coven-strip";
import { sidebarSectionFor } from "@/lib/workspace-navigation";
import { sidebarDestinations } from "@/lib/workspace-destination-policy";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { SessionRow } from "@/lib/types";
import type { InboxItem } from "@/lib/cave-inbox";
import type { NeedsYouItem } from "@/lib/needs-you-inbox";
import type { InboxPrefs } from "@/lib/cave-inbox-prefs";
import { type WorkspaceNavMode } from "@/lib/workspace-navigation";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";
export type SidebarRoleSurfaceRow = {
  /** Generic workspace mode string (`surface:<id>`) — the sidebar never
   *  interprets it, only round-trips it through navigation callbacks. */
  mode: string;
  label: string;
  iconName: Parameters<typeof Icon>[0]["name"];
  description: string;
  /** In All/multi scope, selecting a room first narrows to this owner so the
   *  host can provide its familiar-bound context. */
  familiarId?: string;
};

type SplitMenuRequest = { id: string; label: string; trigger: HTMLButtonElement; x: number; y: number };

export type SidebarMinimalProps = {
  onSplitPage?: (id: string, side: "left" | "right") => void;
  mode: string;
  /** Page modes currently open as secondary split tiles (drag-to-split).
   *  Their rows get a lighter "open in split" wash instead of the active fill,
   *  so the highlight stays honest when a page renders beside the primary. */
  splitPageModes?: readonly string[];
  /** Role Surface rooms visible for the active scope. Registry-driven —
   *  rendered as their own cluster; empty/omitted hides the cluster. */
  roleSurfaces?: readonly SidebarRoleSurfaceRow[];
  sessions: SessionRow[];
  activeSessionId?: string | null;
  onNewChat: () => void;
  onOpenSettings: () => void;
  onModeChange: (mode: string) => void;
  onOpenSession: (id: string) => void;
  /* Notifications — when omitted, the bell is hidden. */
  inboxItems?: InboxItem[];
  inboxPrefs?: InboxPrefs;
  familiars: ResolvedFamiliar[];
  activeFamiliarId?: string | null;
  /** Multiselect scope (≥2 ids) — the header switcher checks members and
   *  summarizes the count on its trigger. */
  selectedFamiliarIds?: ReadonlySet<string>;
  onFamiliarScopeChange: (id: string | null, opts?: { multi?: boolean; preserveSurface?: boolean }) => void;
  responseNeeded?: Set<string>;
  notificationBadgeCount?: number;
  onOpenInbox?: () => void;
  onNotificationPrefsChanged?: () => void;
  /** Live counts surfaced as small nav badges (omitted/0 -> no badge). */
  boardOpenCount?: number;
  scheduleNeedsCount?: number;
  /** Chats stopped on you. */
  chatNeedsCount?: number;
  /** The unseen Needs-you items behind `chatNeedsCount`, in inbox order. Feeds
   *  the coven strip and the "now" card; omitted hides both. */
  needsYouItems?: readonly NeedsYouItem[];
  contextNotice: string | null;
};

// Format a count as a compact nav badge; 0/undefined yields no badge.
function badgeText(n?: number): string | undefined {
  if (!n || n <= 0) return undefined;
  return n > 99 ? "99+" : String(n);
}

// Two kinds of number, drawn two ways. A count of things waiting on you is an
// amber chip; a quantity (open tasks) is plain mono text. Amber means "needs
// you" everywhere in the rail, so a task count must never borrow it.
type ModeBadge = { text: string; tone: "needs" | "count" };

const MODE_BADGES: Partial<Record<WorkspaceNavMode, (props: SidebarMinimalProps) => ModeBadge | undefined>> = {
  chat: (props) => needsBadge(props.chatNeedsCount),
  board: (props) => countBadge(props.boardOpenCount),
  inbox: (props) => needsBadge(props.scheduleNeedsCount),
};

function needsBadge(n?: number): ModeBadge | undefined {
  const text = badgeText(n);
  return text ? { text, tone: "needs" } : undefined;
}

function countBadge(n?: number): ModeBadge | undefined {
  const text = badgeText(n);
  return text ? { text, tone: "count" } : undefined;
}

function FolderRow({
  id,
  label,
  iconName,
  state,
  badge,
  kbd,
  description,
  quiet,
  quietLead,
  onClick,
  onSplitMenu,
}: {
  id: string;
  label: string;
  iconName: Parameters<typeof Icon>[0]["name"];
  state: SidebarRowState;
  badge?: ModeBadge;
  kbd?: string;
  description?: string;
  quiet?: boolean;
  /** First quiet row opens the spacing gap between the daily destinations
   *  and the demoted cluster (surface step, no divider — §8). */
  quietLead?: boolean;
  onClick: () => void;
  onSplitMenu?: (request: SplitMenuRequest) => void;
}) {
  const keys = useKeySymbols();
  const active = state === "active";
  const split = state === "split";
  // Splittable pages can be dragged into the main area to open beside the
  // current surface (desktop snap-to-split). Non-clickable drags don't fire the
  // onClick, so navigation by click is unaffected.
  const draggable = isSplittablePage(id);
  // Native title doubles as a desktop hover tooltip and a touch long-press
  // hint, and is exposed to AT as the button's accessible description.
  const canSplit = draggable && Boolean(onSplitMenu);
  const dragHint = canSplit ? " · drag or right-click to split (Shift+F10)" : "";
  const splitHint = split ? " · open in split" : "";
  const title = description
    ? kbd
      ? `${label} — ${description} (${platformizeHint(kbd, keys)})${dragHint}${splitHint}`
      : `${label} — ${description}${dragHint}${splitHint}`
    : undefined;
  return (
    <button
      type="button"
      className={`sidebar-folder-row${active ? " sidebar-folder-row--active" : ""}${split ? " sidebar-folder-row--split" : ""}${quiet ? " sidebar-folder-row--quiet" : ""}${quietLead ? " sidebar-folder-row--quiet-lead" : ""}`}
      aria-current={active ? "page" : undefined}
      title={title}
      aria-keyshortcuts={canSplit ? "Shift+F10" : undefined}
      onContextMenu={canSplit ? (event) => {
        event.preventDefault();
        event.currentTarget.focus();
        onSplitMenu?.({ id, label, trigger: event.currentTarget, x: event.clientX, y: event.clientY });
      } : undefined}
      onKeyDown={canSplit ? (event) => {
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        event.preventDefault();
        const { left, bottom } = event.currentTarget.getBoundingClientRect();
        onSplitMenu?.({ id, label, trigger: event.currentTarget, x: left, y: bottom });
      } : undefined}
      draggable={draggable || undefined}
      onClick={onClick}
      onDragStart={
        draggable
          ? (e) => {
            e.dataTransfer.setData(PAGE_DRAG_MIME, id);
            e.dataTransfer.setData("text/plain", label);
            e.dataTransfer.effectAllowed = "copy";
            emitPageDragStart({ mode: id, label });
          }
          : undefined
      }
      onDragEnd={draggable ? () => emitPageDragEnd() : undefined}
    >
      <Icon name={iconName} width={CAVE_ICON_SIZE.sidePanelNav} height={CAVE_ICON_SIZE.sidePanelNav} className="sidebar-folder-icon" />
      <span className="sidebar-folder-label">{label}</span>
      {badge && (
        <span className={badge.tone === "needs" ? "sidebar-badge sidebar-badge--needs" : "sidebar-count"}>
          {badge.text}
        </span>
      )}
      {/* The ⌘-number shortcut is no longer shown as a chip here: the numbers
          don't ascend with row position,
          so a visible column read as scrambled. The binding still works, the
          hover/title tooltip still names it, and the Shortcuts sheet (⌘/)
          is the canonical, complete catalog. */}
    </button>
  );
}

export function SidebarMinimal(props: SidebarMinimalProps) {
  const {
    mode,
    onNewChat,
    onOpenSettings,
    onModeChange,
    familiars,
    activeFamiliarId,
    selectedFamiliarIds,
    onFamiliarScopeChange,
    sessions,
    responseNeeded,
  } = props;
  const keys = useKeySymbols();

  // Arrow-key navigation across the flat nav rows: one tab stop, Up/Down moves
  // focus, Home/End jumps. Uses the shared roving-tabindex hook.
  const [splitMenu, setSplitMenu] = React.useState<SplitMenuRequest | null>(null);
  React.useEffect(() => {
    if (!props.onSplitPage) setSplitMenu(null);
  }, [props.onSplitPage]);
  const navScrollRef = React.useRef<HTMLDivElement | null>(null);
  useRovingTabIndex({ containerRef: navScrollRef, itemSelector: ".sidebar-folder-row", orientation: "vertical" });

  // Projects lives only inside the Familiars surface's Projects tab now (and ⌘9 /
  // the /projects deep-link in workspace.tsx open it there) — no sidebar entry.
  const handleModeSelect = (id: WorkspaceNavMode) => {
    onModeChange(id);
  };
  // Every registered room shows. They used to be filtered to the open section,
  // which hid the coding workbench from Home and every other room from Chat.
  const rooms = props.roleSurfaces ?? [];

  // Split on the registry's own `quiet` flag rather than naming destinations
  // here: whatever the policy marks quiet belongs in Explore, so adding one
  // later needs no change in this component.
  const allDestinations = sidebarDestinations();
  // Workspace and Planning stay distinct in the policy (the title bar and the
  // Shortcuts sheet still use them) but render here as ONE run of daily rows
  // with no visible heading: five rows read as a list without being told.
  const dailyDestinations = allDestinations.filter(item => {
    const section = sidebarSectionFor(item.id, item.nav === "quiet");
    return section === "workspace" || section === "planning";
  });
  const exploreDestinations = allDestinations.filter(item => sidebarSectionFor(item.id, item.nav === "quiet") === "explore");

  // One row shape for both sections. `quiet`/`quietLead` are gone: the heading
  // now does what the visual step used to, and keeping both would indent the
  // Explore rows away from their own title.
  const renderDestination = (destination: (typeof allDestinations)[number]) => (
    <FolderRow
      key={destination.id}
      onSplitMenu={props.onSplitPage ? setSplitMenu : undefined}
      id={destination.id}
      label={destination.title}
      iconName={destination.iconName}
      // Active follows the primary mode (Roles/Capabilities keep the
      // Marketplace hub lit); pages open as split tiles get a lighter
      // "open in split" state instead. Derivation in lib/sidebar-nav-state.
      state={sidebarRowState(destination.id, mode, props.splitPageModes)}
      badge={MODE_BADGES[destination.id]?.(props)}
      kbd={destination.kbd}
      description={destination.description}
      onClick={() => handleModeSelect(destination.id)}
    />
  );

  return (
    <nav className="sidebar-minimal" aria-label="Primary">
      <SidebarRailHeader
        familiars={familiars}
        activeFamiliarId={activeFamiliarId ?? null}
        selectedFamiliarIds={selectedFamiliarIds}
        sessions={sessions}
        responseNeeded={responseNeeded}
        onSelectFamiliar={onFamiliarScopeChange}
        onNewChat={onNewChat}
        // The ⌘N hint used to ride the chat sidebar's own rail header. That
        // header is gone with the swap (cave-fh9so), and the shortcut is not —
        // so it moves onto the one rail that is now always mounted, rather
        // than disappearing with the component that happened to host it.
        newChatTitle={platformizeHint("New chat (⌘N)", keys)}
        newChatTrailing={<kbd className="rail-header__new-kbd">{platformizeHint("⌘N", keys)}</kbd>}
        contextNotice={props.contextNotice}
        // Mobile only. On desktop the project and familiar pickers live in the
        // title bar (WorkspaceContextSwitcher, #4967) — rendering them here too
        // put the same two controls on screen twice, one above the other. Below
        // 1024px the title bar context is display:none, so the rail keeps its
        // own copy and nothing is lost there.
        contextMode={mode === "chat" ? "hidden" : "mobile"}
      />

      {props.needsYouItems ? (
        <SidebarCovenStrip
          familiars={familiars}
          sessions={sessions}
          needsYouItems={props.needsYouItems}
          onSelectFamiliar={(id) => onFamiliarScopeChange(id)}
        />
      ) : null}

      <div className="sidebar-nav-scroll" ref={navScrollRef}>
          {/* The heading stays for assistive tech; the eye does not need it. */}
          <SidebarSection id="navigation" label="Daily" labelHidden>
            {dailyDestinations.map((destination) => renderDestination(destination))}
          </SidebarSection>

          {/* Canvas and Memories are their own category rather than a
            silent gap at the end of Navigation. They were already marked
            `quiet` in the registry — the visual step that separated them was
            carrying the meaning a heading should carry, and a step with no
            label leaves the reader to infer why the list pauses. */}
          <SidebarSection
            id="explore"
            label="Explore"
            hideWhenEmpty
            isEmpty={exploreDestinations.length === 0}
          >
            {exploreDestinations.map((destination) => renderDestination(destination))}
          </SidebarSection>

          {/* Role Surface rooms — the active familiar's or selected scope's
            vocation workspaces. Registry-driven: the sidebar renders whatever
            it's handed and never names a role. The cluster keeps them reading
            as chambers of the Cave rather than more app tabs. */}
          <SidebarSection
            id="rooms"
            label="Rooms"
            hideWhenEmpty
            isEmpty={rooms.length === 0}
          >
            {rooms.map((room) => (
              <FolderRow
                key={room.mode}
                onSplitMenu={props.onSplitPage ? setSplitMenu : undefined}
                id={room.mode}
                label={room.label}
                iconName={room.iconName}
                state={sidebarRowState(room.mode, mode, props.splitPageModes)}
                description={room.description}
                onClick={() => {
                  if (room.familiarId && room.familiarId !== activeFamiliarId) {
                    onFamiliarScopeChange(room.familiarId, { preserveSurface: true });
                  }
                  onModeChange(room.mode);
                }}
              />
            ))}
          </SidebarSection>

          {/* No chat list here at all (cave-fh9so). It lives beside the
            conversation, docked in the chat surface, the way the Coding Desk
            docks review beside the source. Even the lightweight recent rollup
            is gone: with the surface rail in place it was a third list on
            screen at once, and the sidebar's job is navigation. */}
      </div>

      {splitMenu && props.onSplitPage && (
        <ContextMenu state={splitMenu} ariaLabel={`Split ${splitMenu.label}`} onClose={() => setSplitMenu(null)}>
          {(["left", "right"] as const).map(side => (
            <PopoverItem key={side} icon={side === "left" ? "ph:arrow-left" : "ph:arrow-right"} onSelect={() => {
              props.onSplitPage?.(splitMenu.id, side);
              setSplitMenu(null);
              splitMenu.trigger.focus();
            }}>
              Open on the {side}
            </PopoverItem>
          ))}
        </ContextMenu>
      )}

      {/* Bottom: Dashboard + Settings, then the version line — shared with the
          WorkspaceSidebar that replaces this host during Chat, and the last
          thing in the rail as well as in the panel. The rail-only account
          avatar that used to close the column is gone: its onClick was
          onOpenSettings, i.e. the same action as the Settings button directly
          above it, and being rail-only it left the footer sitting at a
          different height than its own hover-peek form (#4351). */}
      {props.needsYouItems ? (
        <SidebarNowCard
          familiars={familiars}
          needsYouItems={props.needsYouItems}
          onOpenSession={props.onOpenSession}
        />
      ) : null}
      <SidebarFooter onOpenSettings={onOpenSettings} />
    </nav>
  );
}
