"use client";

import type { ReactNode } from "react";
import { WorkspaceContextSwitcher } from "@/components/workspace-context-switcher";
import { Icon, CAVE_ICON_SIZE } from "@/lib/icon";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { SessionRow } from "@/lib/types";

// Module-level stable identities — creating arrays/sets/functions during render
// gives consumers new references on every call, forcing downstream re-renders.
const EMPTY_SELECTED_FAMILIAR_IDS: ReadonlySet<string> = new Set<string>();

export type SidebarRailHeaderProps = {
  familiars: ResolvedFamiliar[];
  activeFamiliarId?: string | null;
  /** Multiselect scope (≥2 ids) — the trigger summarizes the count. */
  selectedFamiliarIds?: ReadonlySet<string>;
  sessions: SessionRow[];
  responseNeeded?: Set<string>;
  /** `null` scopes to "All familiars". */
  onSelectFamiliar: (id: string | null, opts?: { multi?: boolean }) => void;
  onNewChat: () => void;
  /** Native tooltip on the New-chat button — Chat names its ⌘N shortcut. */
  newChatTitle?: string;
  /** Trailing slot inside the New-chat button. Chat puts its ⌘N hint here
   *  rather than forking the button, which is how the two drifted before. */
  newChatTrailing?: ReactNode;
  contextNotice?: string | null;
  contextMode?: "all" | "mobile" | "hidden";
};

export function SidebarRailHeader({
  familiars,
  activeFamiliarId = null,
  selectedFamiliarIds,
  sessions,
  responseNeeded,
  onSelectFamiliar,
  onNewChat,
  newChatTitle = "New chat",
  newChatTrailing,
  contextNotice,
  contextMode = "all",
}: SidebarRailHeaderProps) {
  const familiarFilter = (
    <WorkspaceContextSwitcher
      allFamiliars={familiars}
      activeFamiliarId={activeFamiliarId}
      selectedFamiliarIds={selectedFamiliarIds ?? EMPTY_SELECTED_FAMILIAR_IDS}
      sessions={sessions}
      responseNeeded={responseNeeded}
      onSelectFamiliar={onSelectFamiliar}
      contextNotice={contextNotice}
    />
  );

  return (
    <div className="rail-header">
      {contextMode === "all" ? (
        <div className="rail-header__scope rail-header__scope--desktop">
          {familiarFilter}
        </div>
      ) : null}
      {contextMode !== "hidden" ? (
        <div className="rail-header__scope rail-header__scope--mobile">
          {familiarFilter}
        </div>
      ) : null}
      <div className="rail-header__actions">
        <button type="button" className="rail-header__new focus-ring" onClick={onNewChat} title={newChatTitle}>
          <Icon
            name="ph:note-pencil"
            className="rail-header__new-icon"
            width={CAVE_ICON_SIZE.sidePanelAction}
            height={CAVE_ICON_SIZE.sidePanelAction}
            aria-hidden
          />
          <span className="rail-header__new-label">New chat</span>
          {newChatTrailing}
        </button>
      </div>
    </div>
  );
}
