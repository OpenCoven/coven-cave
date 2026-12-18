"use client";

import { FamiliarSwitcher } from "@/components/familiar-switcher";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { SessionRow } from "@/lib/types";

export type WorkspaceContextSwitcherProps = {
  allFamiliars: ResolvedFamiliar[];
  activeFamiliarId: string | null;
  selectedFamiliarIds: ReadonlySet<string>;
  onSelectFamiliar: (id: string | null, opts?: { multi?: boolean }) => void;
  sessions: SessionRow[];
  responseNeeded?: Set<string>;
  contextNotice?: string | null;
  variant?: "rail" | "titlebar";
};

export function WorkspaceContextSwitcher({
  allFamiliars,
  activeFamiliarId,
  selectedFamiliarIds,
  onSelectFamiliar,
  sessions,
  responseNeeded,
  contextNotice,
  variant = "rail",
}: WorkspaceContextSwitcherProps) {
  return (
    <div className={`workspace-context-switcher workspace-context-switcher--${variant}`}>
      <div className="workspace-context-switcher__crew">
        <FamiliarSwitcher
          familiars={allFamiliars}
          activeFamiliarId={activeFamiliarId}
          selectedFamiliarIds={selectedFamiliarIds}
          sessions={sessions}
          responseNeeded={responseNeeded}
          onSelectFamiliar={onSelectFamiliar}
          aggregateLabel="All familiars"
          placement="bottom-start"
          labeled
        />
      </div>
      {contextNotice ? <div role="note">{contextNotice}</div> : null}
    </div>
  );
}
