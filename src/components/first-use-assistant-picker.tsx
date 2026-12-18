"use client";

import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { FamiliarIcon } from "@/components/familiar-icon";
import { runtimeDisplayLabel } from "@/lib/harness-adapters";
import { Icon } from "@/lib/icon";
import type { Familiar } from "@/lib/types";

export const SetupSummoningCircle = dynamic(() => import("./familiar-summoning-circle").then(module => module.FamiliarSummoningCircle));

export function FirstUseAssistantPicker({ familiars, selectedId, busy, onSelect, onSummon }: {
  familiars: Familiar[];
  selectedId: string;
  busy: boolean;
  onSelect: (id: string) => void;
  onSummon: () => void;
}) {
  if (!familiars.length) return <Button variant="primary" leadingIcon="ph:magic-wand-fill" disabled={busy} onClick={onSummon}>Summon a familiar</Button>;
  return (
    <div className="first-use-assistant-deck" role="group" aria-label="Your familiars">
      {familiars.map((entry) => {
        const selected = entry.id === selectedId;
        return (
          <Button key={entry.id} type="button" variant="secondary" className="first-use-assistant-card" aria-pressed={selected} onClick={() => onSelect(entry.id)} disabled={busy}>
            <span className="setup-id-avatar" aria-hidden><FamiliarIcon familiar={entry} size="md" /></span>
            <span className="first-use-identity"><strong>{entry.display_name}</strong><small>{entry.role}</small></span>
            {entry.description && <span className="setup-id-description">{entry.description}</span>}
            <span className="setup-id-footer"><span>{entry.harness ? runtimeDisplayLabel(entry.harness) : "Configured familiar"}</span><Icon name={selected ? "ph:check" : "ph:arrow-right"} aria-hidden /></span>
          </Button>
        );
      })}
    </div>
  );
}
