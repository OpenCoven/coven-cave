"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { CovenMark } from "@/components/coven-mark";
import { useSurfaceHistory } from "@/lib/use-surface-history";
import type { FamiliarSettingsTab } from "@/lib/chat-tab-events";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";
import type { Familiar } from "@/lib/types";
import "@/styles/familiar-settings-navigation.css";

export type { FamiliarSettingsTab } from "@/lib/chat-tab-events";

const SETTINGS_TABS = [
  { id: "identity", label: "Identity", icon: "ph:user-circle" },
  { id: "brain", label: "Brain", icon: "ph:brain" },
  { id: "memory", label: "Memory", icon: "ph:books" },
  { id: "vault", label: "Vault", icon: "ph:key" },
  { id: "chat", label: "Chat", icon: "ph:chat-circle-dots" },
] as const;
type VisibleTab = typeof SETTINGS_TABS[number]["id"];
/** One line under each heading: what the section decides, and for whom. */
const ABOUT: Record<VisibleTab, (name: string) => string> = {
  identity: name => `${name}'s name, role, and look.`,
  brain: name => `How ${name} thinks, speaks, and draws.`,
  memory: name => `What ${name} remembers, day by day.`,
  vault: name => `The keys and tokens ${name} can use.`,
  chat: () => "How every familiar's chats are kept and named.",
};

function SettingsLoading() {
  return <div role="status" aria-label="Loading Studio"><SkeletonRows count={4} /></div>;
}
const FamiliarStudioIdentityTab = dynamic(() => import("@/components/familiar-studio-identity-tab").then(module => module.FamiliarStudioIdentityTab), { loading: SettingsLoading, ssr: false });
const FamiliarStudioBrainTab = dynamic(() => import("@/components/familiar-studio-brain-tab").then(module => module.FamiliarStudioBrainTab), { loading: SettingsLoading, ssr: false });
const FamiliarStudioMemoryTab = dynamic(() => import("@/components/familiar-studio-memory-tab").then(module => module.FamiliarStudioMemoryTab), { loading: SettingsLoading, ssr: false });
const VaultPanel = dynamic(() => import("@/components/vault-panel").then(module => module.VaultPanel), { loading: SettingsLoading, ssr: false });
const ChatSettingsView = dynamic(() => import("@/components/chat-settings-view").then(module => module.ChatSettingsView), { loading: SettingsLoading, ssr: false });

type Props = {
  familiar: ResolvedFamiliar;
  familiars: Familiar[];
  allFamiliars: ResolvedFamiliar[];
  initialTab?: FamiliarSettingsTab;
  /** `projects` is a section of the Familiar page, not a Settings tab. */
  onOpenProjects?: () => void;
  onRosterChanged?: () => void;
  scrollWithPanel?: boolean;
};

export function FamiliarSettingsSection(props: Props) {
  // A familiar switch never carries another familiar's drafts or disclosures.
  return <FamiliarSettingsBody key={props.familiar.id} {...props} />;
}

function FamiliarSettingsBody({ familiar, familiars, allFamiliars, initialTab, onOpenProjects, onRosterChanged, scrollWithPanel = false }: Props) {
  const { value: tab, select, show } = useSurfaceHistory<FamiliarSettingsTab>({
    id: `familiar:settings:${familiar.id}`,
    initial: initialTab && initialTab !== "projects" ? initialTab : "identity",
  });
  const displayedTab: VisibleTab = tab === "contract" || tab === "projects" ? "identity" : tab;
  const current = SETTINGS_TABS.find(item => item.id === displayedTab)!;
  const idPrefix = useId();
  const body = useRef<HTMLDivElement>(null);
  const identityScroll = useRef(0);
  useLayoutEffect(() => {
    if (body.current && !scrollWithPanel) body.current.scrollTop = displayedTab === "identity" ? identityScroll.current : 0;
  }, [displayedTab, scrollWithPanel]);
  // Identity owns explicit-save drafts and an undoable lifecycle transaction.
  // Keep it mounted when hidden: effect cleanup must not commit a pending
  // removal on a section switch. It has no background polling. Other editors
  // retain their existing autosave/unmount contract while absent.
  const [identityVisited, setIdentityVisited] = useState(displayedTab === "identity");
  useEffect(() => {
    if (displayedTab === "identity") setIdentityVisited(true);
  }, [displayedTab]);
  useEffect(() => {
    // A stored or deep-linked `projects` target switches the page section.
    if (initialTab === "projects") onOpenProjects?.();
    else if (initialTab) show(initialTab);
  }, [initialTab, onOpenProjects, show]);
  const identity = useMemo(() => {
    const raw = familiars.find(item => item.id === familiar.id);
    const saved = { display_name: raw?.display_name, role: raw?.role, pronouns: raw?.pronouns, description: raw?.description };
    return { saved, original: raw?.original ?? saved };
  }, [familiars, familiar.id]);

  return (
    <section className="familiar-tab__settings" aria-label={`Studio for ${familiar.display_name}`}>
      <div className="familiar-studio-crown-field"><CovenMark className="familiar-studio-crown" /></div>
      <header className="familiar-studio-head">
        <div className="familiar-studio-head__title">
          <h3>{current.label}</h3>
          <p>{ABOUT[displayedTab](familiar.display_name)}</p>
        </div>
        <Tabs<FamiliarSettingsTab> variant="segment" indicator="slide" size="sm" idPrefix={idPrefix}
          ariaLabel="Studio sections" className="familiar-studio-bar" value={displayedTab} onChange={select} items={SETTINGS_TABS} />
      </header>
      <div ref={body} className="familiar-tab__settings-body familiar-studio__body" data-studio-section={displayedTab}
        onScroll={event => { if (!scrollWithPanel && displayedTab === "identity") identityScroll.current = event.currentTarget.scrollTop; }}>
        {SETTINGS_TABS.map(item => (
          <div key={item.id} role="tabpanel" id={`${idPrefix}-panel-${item.id}`}
            aria-label={item.label} hidden={displayedTab !== item.id} tabIndex={0} className="familiar-settings-panel focus-ring-inset">
            {item.id === "identity" && (identityVisited || displayedTab === "identity") ? (
                <FamiliarStudioIdentityTab familiar={familiar}
                  focusContract={tab === "contract"}
                  savedValues={identity.saved} originalValues={identity.original}
                  allFamiliars={allFamiliars} onRosterChanged={onRosterChanged} />
            ) : null}
            {item.id === displayedTab && item.id === "brain" ? <FamiliarStudioBrainTab familiar={familiar} /> : null}
            {item.id === displayedTab && item.id === "memory" ? <FamiliarStudioMemoryTab familiar={familiar} allFamiliars={familiars} /> : null}
            {item.id === displayedTab && item.id === "vault" ? <VaultPanel familiarId={familiar.id} familiarName={familiar.display_name} /> : null}
            {item.id === displayedTab && item.id === "chat" ? <ChatSettingsView /> : null}
          </div>
        ))}
      </div>
    </section>
  );
}
