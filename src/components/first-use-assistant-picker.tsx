"use client";

import "@/styles/first-use-guide.css";
import { Disclosure, DisclosureSection } from "@/components/ui/disclosure";
import { useCallback, useEffect, useRef, useState } from "react";
import { Input } from "@opencoven/ui/components/ui/input";
import { SegmentedRadioGroup } from "@opencoven/ui/components/ui/segmented-control";
import { Button } from "@/components/ui/button";
import { FamiliarIcon } from "@/components/familiar-icon";
import { Icon } from "@/lib/icon";
import type { Familiar } from "@/lib/types";
import { slugifyFamiliarId } from "@/lib/onboarding-familiars";
import { OnboardingRuntimeStep } from "@/components/onboarding-runtime-step";

type Runtime = { id: string; label: string; installed: boolean; chatSupported: boolean };
const STARTERS = [
  { id: "codex", label: "Codex", icon: "ph:code" },
  { id: "claude", label: "Claude Code", icon: "ph:sparkle" },
  { id: "copilot", label: "GitHub Copilot", icon: "ph:compass" },
] as const;
type StarterId = (typeof STARTERS)[number]["id"];

/** Selection configures an identity, never authenticates a provider or grants access. */
export function FirstUseAssistantPicker({ familiars, selectedId, busy, onSelect, onCreated, onRefresh, onAdvanced, focusName = false, showRefresh = true, onInteract, onReconciliationChange }: {
  familiars: Familiar[];
  selectedId: string;
  busy: boolean;
  onSelect: (id: string) => void;
  onCreated: (familiar: Familiar) => void;
  onRefresh: () => void | Promise<Familiar[] | null>;
  focusName?: boolean;
  showRefresh?: boolean;
  onInteract?: (control: HTMLElement) => void;
  onReconciliationChange?: (pending: boolean) => void;
  onAdvanced?: () => void;
}) {
  const [createExpanded, setCreateExpanded] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusName || createExpanded) {
      nameInput.current?.focus();
      nameInput.current?.select();
    }
  }, [focusName, createExpanded]);
  const creatingRef = useRef(false);
  const createdToFocus = useRef<string | null>(null);
  const [runtimeId, setRuntimeId] = useState<StarterId>("codex");
  const [runtimes, setRuntimes] = useState<Runtime[]>([]);
  const [inventoryStatus, setInventoryStatus] = useState<"loading" | "ready" | "error">("loading");
  const [name, setName] = useState("Sage");
  const [creating, setCreating] = useState(false);
  const [uncertainId, setUncertainId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);
  const installedRuntime = useCallback((ready: boolean) => { if (ready) setEpoch((value) => value + 1); }, []);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/harnesses", { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.harnesses)) throw new Error("Couldn't check installed assistants. Retry.");
      if (!controller.signal.aborted) { setRuntimes(data.harnesses); setInventoryStatus("ready"); }
    }).catch(() => { if (!controller.signal.aborted) setInventoryStatus("error"); });
    return () => controller.abort();
  }, [epoch]);
  const installed = runtimes.some((entry) => entry.id === runtimeId && entry.installed && entry.chatSupported);
  const starter = STARTERS.find((entry) => entry.id === runtimeId)!;
  const disabled = busy || creating;
  async function createAssistant() {
    if (!installed || disabled || !name.trim() || uncertainId || creatingRef.current) return;
    const id = slugifyFamiliarId(name);
    if (!id) { setError("Choose a familiar name with letters or numbers."); return; }
    creatingRef.current = true; setCreating(true);
    setError(null);
    let refused = false;
    try {
      const response = await fetch("/api/familiars", {
        method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ familiar: { id, displayName: name.trim(), description: "A collaborator for exploring projects and making progress.", role: "Project assistant", glyph: "ph:sparkle", harness: runtimeId, runtime: { kind: "local" } } }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok || typeof data.id !== "string" || !data.id.trim()) {
        refused = !response.ok && response.status < 500;
        throw new Error(data.error ?? "Couldn't create this familiar. Refresh the list before trying again.");
      }
      createdToFocus.current = data.id;
      onCreated({ id: data.id, display_name: name.trim(), role: "Project assistant", harness: runtimeId, emoji: "ph:sparkle" });
    } catch (cause) {
      // A transport failure may follow a committed create. Never retry it blindly.
      if (!refused) {
        setUncertainId(id);
        onReconciliationChange?.(true);
      }
      setError(cause instanceof Error ? cause.message : "Couldn't create this familiar.");
    } finally { creatingRef.current = false; setCreating(false); }
  }
  async function checkConnections() {
    setEpoch(value => value + 1);
    const roster = await onRefresh();
    if (!uncertainId || !Array.isArray(roster)) return;
    const recovered = roster.find(entry => entry.id === uncertainId);
    setUncertainId(null);
    onReconciliationChange?.(false);
    if (recovered) {
      setError(null);
      createdToFocus.current = recovered.id;
      onCreated(recovered);
    } else {
      setError("The familiar was not created. You can retry or choose another name.");
    }
  }
  const createFields = (
    <div className="first-use-create" onFocusCapture={event => onInteract?.(event.target)}>
      <div className="setup-id-preview" aria-label="Identity preview">
        <span className="setup-id-avatar"><Icon name={starter.icon} aria-hidden /></span>
        <span className="first-use-identity"><strong>{name.trim() || "Your familiar"}</strong><small>{starter.label} · Project assistant</small></span>
      </div>
      <fieldset className="first-use-runtime-field"
        onKeyDownCapture={event => {
          if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
          const radios = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]:enabled'));
          const index = radios.indexOf(event.target as HTMLButtonElement);
          if (index < 0) return;
          event.preventDefault();
          event.stopPropagation();
          const next = radios[(index + (["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : radios.length - 1)) % radios.length];
          next.focus();
          next.click();
        }}
      >
        <legend>Harness</legend>
        <SegmentedRadioGroup<StarterId>
          name="first-use-runtime"
          aria-label="Harness"
          className="w-full items-stretch"
          equalWidth
          value={runtimeId}
          disabled={disabled || Boolean(uncertainId)}
          onValueChange={(id) => { setRuntimeId(id); setError(null); }}
          options={STARTERS.map(({ id, label, icon }) => ({
            value: id, accessibleLabel: label,
            label: <span className="first-use-runtime-label"><Icon name={icon} aria-hidden />{label}{id === runtimeId && <Icon name="ph:check" aria-hidden />}</span>,
          }))}
        />
      </fieldset>
      <form className="first-use-create-form" onSubmit={(event) => { event.preventDefault(); void createAssistant(); }}>
        <label className="first-use-field" htmlFor="first-use-name">Familiar name
          <Input ref={nameInput} id="first-use-name" value={name} disabled={disabled || Boolean(uncertainId)} onChange={(event) => setName(event.target.value)} />
        </label>
        {inventoryStatus === "error" && <div role="alert">Couldn’t check installed harnesses. <Button size="sm" onClick={() => { setInventoryStatus("loading"); setEpoch(value => value + 1); }}>Check harnesses</Button></div>}
        {inventoryStatus === "ready" && !installed && <OnboardingRuntimeStep key={runtimeId} open target={runtimeId} onReadyChange={installedRuntime} />}
        <div className="first-use-create-footer">
          <p className="first-use-fine">Sign in if requested when you first send a message.</p>
          <Button type="submit" variant="primary" loading={creating} disabled={disabled || !installed || !name.trim() || Boolean(uncertainId)}>{creating ? "Creating familiar…" : "Create familiar"}</Button>
        </div>
      </form>
    </div>
  );

  return <div className="first-use-assistants">
    {familiars.length > 0 ? <>
      <div className="first-use-assistant-deck" role="group" aria-label="Your familiars">
        {familiars.map((entry) => {
          const selected = entry.id === selectedId;
          return (
            <Button key={entry.id} type="button" variant="secondary" className="first-use-assistant-card" ref={(button) => {
              if (button && !button.disabled && createdToFocus.current === entry.id) {
                createdToFocus.current = null;
                button.focus();
              }
            }} aria-pressed={selected} onClick={() => onSelect(entry.id)} disabled={disabled}>
              <span className="setup-id-avatar" aria-hidden><FamiliarIcon familiar={entry} size="md" /></span>
              <span className="first-use-identity"><strong>{entry.display_name}</strong><small>{entry.role}</small></span>
              {entry.description && <span className="setup-id-description">{entry.description}</span>}
              <span className="setup-id-footer"><span>{STARTERS.find(({ id }) => id === entry.harness)?.label ?? entry.harness ?? "Configured familiar"}</span><Icon name={selected ? "ph:check" : "ph:arrow-right"} aria-hidden /></span>
            </Button>
          );
        })}
      </div>
      <Disclosure className="first-use-disclosure" summary="Create a familiar" onOpenChange={setCreateExpanded} preview={`${STARTERS.length} harnesses`}><DisclosureSection>{createFields}</DisclosureSection></Disclosure>
    </> : createFields}
    {error ? <p role="alert" className="first-use-error">{error}{uncertainId ? ` Check whether “${uncertainId}” was created before trying again.` : ""}</p> : null}
    {(showRefresh || uncertainId || onAdvanced) && <div className="first-use-secondary-actions" role="group" aria-label="Familiar connections">
      {(showRefresh || uncertainId) && <Button variant="secondary" size="sm" leadingIcon="ph:arrows-clockwise" disabled={disabled} onClick={() => void checkConnections()}>{uncertainId ? "Check creation" : "Refresh familiars"}</Button>}
      {onAdvanced && <Button variant="ghost" size="sm" leadingIcon="ph:plugs" onClick={onAdvanced} disabled={disabled}>More ways to connect</Button>}
    </div>}
  </div>;
}
