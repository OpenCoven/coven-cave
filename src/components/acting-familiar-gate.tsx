"use client";

import { useId, useRef, useState } from "react";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DEFAULT_FAMILIAR_GLYPH } from "@/lib/familiar-glyph";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import { Icon } from "@/lib/icon";
import "@/styles/familiar-chooser.css";

type Props = {
  open: boolean;
  actionLabel: string;
  eligibleFamiliars: ResolvedFamiliar[];
  projectName: string | null;
  onChoose: (familiarId: string) => void;
  onClose: () => void;
};

const TITLE = "Choose a familiar";

function FamiliarChoices({ eligibleFamiliars, projectName, onChoose }: Pick<Props, "eligibleFamiliars" | "projectName" | "onChoose">) {
  const [query, setQuery] = useState("");
  const listId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const nameCounts = new Map<string, number>();
  const options = eligibleFamiliars.map(familiar => {
    const name = familiar.display_name.trim() || familiar.id;
    const nameKey = name.toLowerCase();
    nameCounts.set(nameKey, (nameCounts.get(nameKey) ?? 0) + 1);
    return { familiar, name, nameKey };
  });
  if (!options.length) {
    return <EmptyState compact icon="ph:user-circle"
      headline={projectName ? "No familiars have access to this project" : "No familiars are available"}
      subtitle={projectName ? `Manage access for ${projectName} before continuing.` : "Summon a familiar before continuing."} />;
  }
  const showSearch = options.length > 6 || query.length > 0;
  const search = query.trim().toLowerCase();
  const matches = options.filter(({ familiar, name }) =>
    [name, familiar.id, familiar.role, familiar.harness].some(value => value?.toLowerCase().includes(search)));
  return <>
    {showSearch && <SearchInput ref={searchRef} aria-label="Find a familiar" placeholder="Find a familiar…" value={query} onValueChange={setQuery} />}
    {matches.length ? (
      <ul className="familiar-chooser__roster" aria-label="Eligible familiars">
        {matches.map(({ familiar, name, nameKey }) => {
          const sameName = (nameCounts.get(nameKey) ?? 0) > 1;
          const role = familiar.role?.trim() || familiar.harness?.trim();
          const monogram = !familiar.avatarImage && !familiar.avatarImageFallback && !familiar.orderEmblemImage && familiar.glyph === DEFAULT_FAMILIAR_GLYPH;
          const detailId = `${listId}-${encodeURIComponent(familiar.id)}`;
          return <li key={familiar.id}>
            <button type="button" className="familiar-chooser__card focus-ring"
              aria-label={sameName ? `${name} (${familiar.id})` : name}
              aria-describedby={role ? detailId : undefined}
              onClick={() => onChoose(familiar.id)}>
              <span className="familiar-chooser__portrait" aria-hidden="true">
                {monogram ? Array.from(name)[0]?.toLocaleUpperCase() : <FamiliarAvatar familiar={familiar} size="lg" />}
              </span>
              <span className="familiar-chooser__identity">
                <strong>{name}</strong>
                {sameName && <code>{familiar.id}</code>}
                {role && <span id={detailId}>{role}</span>}
              </span>
              <Icon name="ph:arrow-right" width={16} className="familiar-chooser__arrow" aria-hidden />
            </button>
          </li>;
        })}
      </ul>
    ) : (
      <EmptyState compact headline="No matching familiars" actions={
        <Button variant="secondary" onClick={() => {
          setQuery("");
          searchRef.current?.focus();
        }}>Clear search</Button>
      } />
    )}
  </>;
}

export function ActingFamiliarGate({ open, actionLabel, eligibleFamiliars, projectName, onChoose, onClose }: Props) {
  const contextId = useId();
  return (
    <Modal open={open} onClose={onClose} ariaLabel={TITLE} ariaDescribedBy={contextId} cycleTabFocus>
      <div className="familiar-chooser">
        <header className="familiar-chooser__header">
          <div>
            <p id={contextId} className="familiar-chooser__context">{actionLabel}</p>
            <h2>{TITLE}</h2>
          </div>
          <Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
        </header>
        <FamiliarChoices eligibleFamiliars={eligibleFamiliars} projectName={projectName} onChoose={onChoose} />
      </div>
    </Modal>
  );
}
