"use client";

/**
 * ChatFamiliarView — the chat surface's Familiar tab.
 *
 * Familiar page (cave-moig), scoped to the ACTIVE familiar
 * (cave-k8b0a): the tab describes who you're chatting with — the app-wide
 * scope dropdown at the top-left of the sidebar is the ONLY place a familiar
 * is switched, so the tab hosts no roster of its own. An identity hero
 * (avatar, serif name, presence,
 * live Runtime/Model/Voice selects, Edit in Studio, New chat) over a six-tab
 * band: Identity · Skills · MCP · Analytics · Memory · Settings. Capability data still
 * flows through useCapabilitySnapshot (/api/roles, /api/skills/local,
 * /api/capabilities?harness=, /api/harnesses) and is derived once into a
 * shared section model; the lifecycle/scope state machine
 * (deriveFamiliarTabState) is unchanged.
 */

// The familiar Settings tab mounts FamiliarStudio{Identity,Memory}Tab, whose
// rules left the globals facade in cave-dkdev. This root is dynamic(), so the
// sheet ships with this chunk rather than with every route.
import "@/styles/settings-familiars.css";

import { RosterRecoveryButton } from "@/components/roster-recovery-button";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useVisualViewport } from "@/lib/use-viewport";
import type { Familiar } from "@/lib/types";
import { Icon } from "@/lib/icon";
import { SkeletonRows } from "@/components/ui/skeleton";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { DisclosurePanel } from "@/components/ui/disclosure";
import { PageTabs } from "@/components/ui/tabs";
import { useSurfaceHistory } from "@/lib/use-surface-history";
import { Button } from "@/components/ui/button";
import { StandardSelect, type StandardSelectOption } from "@/components/ui/select";
import { useResolvedFamiliars, type ResolvedFamiliar } from "@/lib/familiar-resolve";
import { deriveFamiliarTabState } from "@/lib/familiar-tab-state";
import { deriveFamiliarSectionData } from "@/lib/familiar-tab-section-model";
import type { HarnessCapabilityManifest } from "@/app/api/capabilities/route";
import type { RoleEntry } from "@/app/api/roles/route";
import type { LocalSkillEntry } from "@/app/api/skills/local/route";
import {
  canonicalHarnessId,
  isBindableRuntimeChoice,
  type AdapterReport,
} from "@/lib/harness-adapters";
import { CHAT_OPEN_SKILLS_EVENT, consumeSkillsTabPending, consumeFamiliarSettingsPending, type FamiliarSettingsTab } from "@/lib/chat-tab-events";
import { FAMILIAR_OPEN_CONNECTORS_EVENT, consumeConnectorsTabPending } from "@/lib/familiar-connectors-events";
import { FAMILIAR_OPEN_PROJECTS_EVENT, consumeFamiliarProjectsPending } from "@/lib/familiar-projects-events";
import { ProjectsView } from "@/components/lazy-surfaces";
import { openFamiliarStudioSettingsTab } from "@/lib/familiar-studio-context";
import { listVoiceProviders } from "@/lib/voice/registry";
import { inventoryProvenanceLabel, useRuntimeModelInventory } from "@/lib/use-runtime-model-options";
import { modelForRuntimeSwitch } from "@/lib/runtime-models";
import { localCodexBackendInfo } from "@/lib/local-codex";
import { relativeTime } from "@/lib/relative-time";
import { FamiliarSkillsSection } from "@/components/familiar-tab-skills";
import { FamiliarIdentitySection } from "@/components/familiar-tab-identity";
import { FamiliarMcpSection } from "@/components/familiar-tab-mcp";
import { FamiliarSettingsSection } from "@/components/familiar-tab-settings";
import { CovenMark } from "@/components/coven-mark";
import "@/styles/familiar-tab.css";
import { whenStartupSettled } from "@/lib/startup-gate";
import { sharedJsonFetch } from "@/lib/shared-json-fetch";

// ── Identity hero ────────────────────────────────────────────────────────────

/** PATCH one familiar's cave binding; the roster refresh event catches every
 *  other reader up immediately (same contract as the Studio's Brain tab). */
async function saveFamiliarBinding(
  familiarId: string,
  patch: Record<string, unknown>,
): Promise<string | null> {
  try {
    const res = await fetch("/api/config", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ familiars: { [familiarId]: patch } }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) return String(json.error ?? res.statusText);
    window.dispatchEvent(new Event("cave:familiars-refresh"));
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

/**
 * Identity hero — answers "who am I chatting with?" before the section tabs
 * below. Identity paints immediately (nothing here waits on the capability
 * fetches); the Runtime/Model/Voice selects edit the live binding in place
 * via /api/config, the same writer the Studio's Brain tab uses.
 */
function FamiliarIdentityHero({
  familiar,
  harnesses,
  daemonRunning,
  onStartChat,
  settingsOpen = false,
  showDescription = true,
}: {
  familiar: Familiar;
  harnesses: AdapterReport[];
  daemonRunning?: boolean;
  onStartChat?: (familiarId: string) => void;
  settingsOpen?: boolean;
  /** Identity's About card carries the description, so the hero steps back. */
  showDescription?: boolean;
}) {
  const heroList = useMemo(() => [familiar], [familiar]);
  const resolved = useResolvedFamiliars(heroList, { includeArchived: true })[0];

  const activeSessions = familiar.active_sessions ?? 0;
  const roleLine = resolved?.role || familiar.role;
  // "offline · last seen 2h ago" — the honest half of presence: reachability
  // comes from the daemon, recency from the familiar's own activity record.
  const lastSeen = daemonRunning ? "" : relativeTime(familiar.last_seen);

  return (
    <header className="familiar-tab__hero">
      {resolved ? (
        <span className="familiar-tab__avatar">
          <FamiliarAvatar familiar={resolved} size="xl" expandable />
        </span>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h2 className="familiar-tab__name">{resolved?.display_name ?? familiar.display_name}</h2>
          {roleLine ? (
            <span className="familiar-tab__role">
              {roleLine}
            </span>
          ) : null}
          <span className="familiar-tab__presence" data-online={daemonRunning ? "true" : "false"}>
            <span
              aria-hidden="true"
              className={`inline-flex h-1.5 w-1.5 rounded-full ${
                daemonRunning ? "bg-[var(--accent-presence)]" : "bg-[var(--text-muted)]"
              }`}
            />
            {daemonRunning ? "online" : "offline"}
            {lastSeen ? (
              <>
                {" · last seen "}
                <time dateTime={familiar.last_seen ?? undefined}>{lastSeen}</time>
              </>
            ) : null}
          </span>
          {activeSessions > 0 ? (
            <span className="rounded-[var(--radius-pill)] bg-[var(--accent-presence)]/15 px-1.5 py-0.5 text-[length:var(--text-2xs)] text-[var(--accent-presence)]">
              {activeSessions} active session{activeSessions === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>
        {showDescription && familiar.description ? (
          <p className="familiar-tab__lede" title={familiar.description}>
            {familiar.description}
          </p>
        ) : null}
        {!settingsOpen ? <FamiliarBindingControls familiar={familiar} harnesses={harnesses} /> : null}
      </div>
      <div className="familiar-tab__actions flex shrink-0 items-center gap-2">
        {!settingsOpen ? <Button
          variant="secondary"
          size="sm"
          trailingIcon="ph:arrow-square-out"
          onClick={() => openFamiliarStudioSettingsTab("identity", familiar.id)}
          aria-label={`Edit ${familiar.display_name} in the Familiar Studio`}
        >
          Edit in Studio
        </Button> : null}
        {onStartChat ? (
          <Button
            variant="primary"
            size="sm"
            leadingIcon="ph:plus"
            onClick={() => onStartChat(familiar.id)}
          >
            New chat
          </Button>
        ) : null}
      </div>
    </header>
  );
}

/** Quick binding controls are absent while their canonical Settings editor is open. */
function FamiliarBindingControls({ familiar, harnesses }: { familiar: Familiar; harnesses: AdapterReport[] }) {
  const [saveError, setSaveError] = useState<string | null>(null);
  // Runtime select: "" inherits the cave default; anything else is a
  // per-familiar override (binding key: harness).
  const defaultHarnessId = canonicalHarnessId(familiar.defaultHarness ?? familiar.harness ?? "");
  const defaultHarness = harnesses.find((h) => canonicalHarnessId(h.id) === defaultHarnessId);
  const runtimeValue = familiar.harnessOverride ?? "";
  const runtimeOptions: StandardSelectOption<string>[] = [
    { value: "", label: `Default${defaultHarness ? ` · ${defaultHarness.label}` : ""}`, detail: "Inherit the cave runtime" },
    // Same binding-picker policy as the Studio Brain tab: tool installs the
    // daemon reports (Coven Code) aren't per-familiar runtime choices.
    ...harnesses
      .filter((h) => isBindableRuntimeChoice(h.id))
      .map((h) => {
        const availability = h.availability;
        if (availability && availability.state !== "ready") {
          return {
            value: h.id,
            label: `${h.label}${availability.state === "missing" ? " (not installed)" : " (unavailable)"}`,
            detail: availability.message,
          };
        }
        return {
          value: h.id,
          label: h.label,
          detail: [h.version, h.installed ? null : "not installed"].filter(Boolean).join(" · ") || undefined,
        };
      }),
  ];

  // Model select shares the chat inventory. A saved id outside the current
  // inventory remains visible without becoming a selectable supported model.
  const effectiveHarness = familiar.harness ?? defaultHarnessId;
  const runtimeModelInventory = useRuntimeModelInventory(effectiveHarness, familiar.id);
  const runtimeModelOptions = runtimeModelInventory.models;
  const modelValue = familiar.model ?? "";
  // Local Codex backends have no default model, so, as in the composer chip,
  // only their real models are offered.
  const harnessHasNoDefault = localCodexBackendInfo(effectiveHarness) !== null;
  const modelOptions: StandardSelectOption<string>[] = [
    ...(harnessHasNoDefault ? [] : [{
      value: "",
      label: familiar.model === "" || runtimeModelInventory.defaultOwner === "runtime"
        ? "Harness default"
        : "Cave default",
      detail: inventoryProvenanceLabel(runtimeModelInventory.provenance, runtimeModelInventory.loading),
    }]),
    ...runtimeModelOptions.map((m) => ({ value: m.id, label: m.label ?? m.id, detail: m.id })),
  ];
  if (modelValue && !modelOptions.some((o) => o.value === modelValue)) {
    modelOptions.push({ value: modelValue, label: modelValue, detail: "Saved selection · not in current inventory", disabled: true });
  }

  // Voice select: provider-level binding; the full voice picker (specific
  // voice ids, previews) stays in the Studio's Brain tab.
  const voiceValue = familiar.voiceProvider ?? "";
  const voiceOptions: StandardSelectOption<string>[] = [
    { value: "", label: "No voice", detail: "Silent familiar" },
    ...listVoiceProviders().map((p) => ({
      value: p.id,
      label: p.id === voiceValue && (familiar.voiceName || familiar.voiceModel)
        ? `${p.label} · ${familiar.voiceName || familiar.voiceModel}`
        : p.label,
      detail: p.id === voiceValue ? "Bound voice — tune in Studio" : undefined,
    })),
  ];

  async function bind(patch: Record<string, unknown>) {
    setSaveError(null);
    const error = await saveFamiliarBinding(familiar.id, patch);
    if (error) setSaveError(`Couldn't save: ${error}`);
  }

  return <>
        <div className="familiar-tab__props">
          <div className="familiar-tab__prop">
            <span className="familiar-tab__prop-label" aria-hidden="true">Runtime</span>
            <StandardSelect
              label="Harness"
              value={runtimeValue}
              onChange={(v) => void bind({ harness: v, model: modelForRuntimeSwitch(v) })}
              options={runtimeOptions}
            />
          </div>
          <div className="familiar-tab__prop">
            <span className="familiar-tab__prop-label" aria-hidden="true">Model</span>
            <StandardSelect
              label={`Model · ${inventoryProvenanceLabel(runtimeModelInventory.provenance, runtimeModelInventory.loading)}`}
              value={modelValue}
              onChange={(v) => void bind({ model: v })}
              options={modelOptions}
              placeholder={harnessHasNoDefault ? "Choose model" : undefined}
            />
          </div>
          <div className="familiar-tab__prop">
            <span className="familiar-tab__prop-label" aria-hidden="true">Voice</span>
            <StandardSelect
              label="Voice"
              value={voiceValue}
              onChange={(v) => void bind({ voiceProvider: v })}
              options={voiceOptions}
            />
          </div>
        </div>
        {saveError ? (
          <p role="status" className="mt-1 text-[length:var(--text-2xs)] text-[var(--color-warning)]">
            {saveError}
          </p>
        ) : null}
  </>;
}

// ── Capability panel ─────────────────────────────────────────────────────────

type CapabilitySnapshot = {
  rolesAvailable: boolean;
  roles: RoleEntry[];
  localSkills: LocalSkillEntry[];
  harnessCapabilities: HarnessCapabilityManifest[];
  harnesses: AdapterReport[];
  loading: boolean;
  errors: string[];
};

/** One shared capability loader serves both the overview and detail states. */
function useCapabilitySnapshot(harnessId?: string): CapabilitySnapshot {
  const [snapshot, setSnapshot] = useState<CapabilitySnapshot>({
    rolesAvailable: false,
    roles: [],
    localSkills: [],
    harnessCapabilities: [],
    harnesses: [],
    loading: true,
    errors: [],
  });

  useEffect(() => {
    let cancelled = false;
    setSnapshot((current) => ({ ...current, loading: true, errors: [] }));
    const capabilitiesUrl = harnessId
      ? `/api/capabilities?harness=${encodeURIComponent(harnessId)}`
      : "/api/capabilities";

    // Not needed until it is on screen: wait out app load (#5649).
    void whenStartupSettled().then(() => cancelled ? Promise.reject(new Error("unmounted")) : Promise.all([
      // Shared across remounts — a familiar switch remounts this panel (#5663).
      sharedJsonFetch<{ ok: boolean; roles?: RoleEntry[]; error?: string }>("/api/roles")
        .then(({ data }) => data ?? { ok: false as const, error: "roles fetch failed" })
        .catch(() => ({ ok: false as const, error: "roles fetch failed" })),
      sharedJsonFetch<{ ok: boolean; skills?: LocalSkillEntry[]; error?: string }>("/api/skills/local")
        .then(({ data }) => data ?? { ok: false as const, error: "skills/local fetch failed" })
        .catch(() => ({ ok: false as const, error: "skills/local fetch failed" })),
      sharedJsonFetch<{ ok: boolean; harness_capabilities?: HarnessCapabilityManifest[]; error?: string }>(capabilitiesUrl)
        .then(({ data }) => data ?? { ok: false as const, error: "capabilities fetch failed" })
        .catch(() => ({ ok: false as const, error: "capabilities fetch failed" })),
      sharedJsonFetch<{ ok: boolean; harnesses?: AdapterReport[]; error?: string }>("/api/harnesses")
        .then(({ data }) => data ?? { ok: false as const, error: "harnesses fetch failed" })
        .catch(() => ({ ok: false as const, error: "harnesses fetch failed" })),
    ])).then(([rolesRes, skillsRes, capsRes, harnessesRes]) => {
      if (cancelled) return;
      const errors: string[] = [];
      if (!rolesRes.ok) errors.push(rolesRes.error ?? "roles unavailable");
      if (!skillsRes.ok) errors.push(skillsRes.error ?? "local skills unavailable");
      if (!capsRes.ok) errors.push(capsRes.error ?? "capabilities unavailable");
      if (!harnessesRes.ok) errors.push(harnessesRes.error ?? "harnesses unavailable");
      setSnapshot({
        rolesAvailable: rolesRes.ok,
        roles: rolesRes.ok ? rolesRes.roles ?? [] : [],
        localSkills: skillsRes.ok ? skillsRes.skills ?? [] : [],
        harnessCapabilities: capsRes.ok ? capsRes.harness_capabilities ?? [] : [],
        harnesses: harnessesRes.ok ? harnessesRes.harnesses ?? [] : [],
        loading: false,
        errors,
      });
    }).catch(() => {
      // Unmounted before app load settled: nothing to show.
    });
    return () => { cancelled = true; };
  }, [harnessId]);

  return snapshot;
}

function FamiliarRosterWarning({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      className="familiar-scope-overview__notice flex items-center justify-between gap-3 px-4 py-2 text-[length:var(--text-xs)] text-[var(--color-warning)]"
      role="status"
    >
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <Icon name="ph:warning-circle" width={13} aria-hidden />
        <span className="truncate">Roster refresh failed. Showing the last known roster.</span>
      </span>
      {onRetry ? (
        <button type="button" className="focus-ring shrink-0 rounded px-1.5 py-1 underline underline-offset-2" onClick={onRetry}>
          Retry
        </button>
      ) : null}
      <span className="sr-only">{message}</span>
    </div>
  );
}

function familiarCapabilitySummary(familiar: ResolvedFamiliar, snapshot: CapabilitySnapshot) {
  const harnessId = canonicalHarnessId(familiar.harness ?? "codex");
  const roles = snapshot.roles.filter(
    (role) => role.active && (role.familiar === familiar.id || role.familiar === "all" || role.familiar === "global"),
  );
  const roleSkills = roles.flatMap((role) => role.skills);
  const localSkills = snapshot.localSkills.filter(
    (skill) => skill.familiar === "global" || (skill.familiar as string) === familiar.id,
  );
  const manifest = snapshot.harnessCapabilities.find(
    (item) => canonicalHarnessId(item.harness_id) === harnessId,
  );
  const skillIds = new Set([
    ...roleSkills,
    ...localSkills.map((skill) => skill.id),
    ...(manifest?.skills ?? []).map((skill) => skill.id),
  ]);
  const enabledPlugins = (manifest?.plugins ?? []).filter((plugin) => plugin.enabled).length;
  const harness = snapshot.harnesses.find(
    (item) => canonicalHarnessId(item.id) === harnessId,
  );
  return {
    roleCount: roles.length,
    skillCount: skillIds.size,
    capabilityCount: enabledPlugins,
    runtime: [harness?.label ?? harnessId, familiar.model].filter(Boolean).join(" · "),
    installed: harness?.installed,
    availability: harness?.availability,
  };
}

function FamiliarScopeOverview({
  kind,
  familiars,
  missingCount,
  daemonRunning,
  rosterWarning,
  onRetry,
  onSelect,
}: {
  kind: "all" | "subset";
  familiars: ResolvedFamiliar[];
  missingCount?: number;
  daemonRunning?: boolean;
  rosterWarning?: string | null;
  onRetry?: () => void;
  onSelect: (familiarId: string) => void;
}) {
  const snapshot = useCapabilitySnapshot();
  const title = kind === "all" ? "All familiars" : "Selected familiars";
  return (
    <section className="chat-familiar-view flex h-full min-h-0 flex-col overflow-y-auto" aria-label={`${title} overview`}>
      {rosterWarning ? <FamiliarRosterWarning message={rosterWarning} onRetry={onRetry} /> : null}
      <header className="familiar-scope-overview__header px-4 pb-3 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-serif text-[length:var(--text-xl)] font-medium text-[var(--text-primary)]">{title}</h2>
            <p className="mt-1 text-[length:var(--text-xs)] text-[var(--text-muted)]">
              {kind === "all"
                ? `${familiars.length} in the active roster. Choose one to inspect its full capabilities.`
                : `${familiars.length} in this scope. Opening the tab has not changed your selection.`}
            </p>
          </div>
          {snapshot.loading ? <span className="text-[length:var(--text-2xs)] text-[var(--text-muted)]" role="status">Scanning capabilities…</span> : null}
        </div>
        {missingCount ? (
          <p className="mt-2 text-[length:var(--text-xs)] text-[var(--color-warning)]" role="status">
            {missingCount} selected familiar{missingCount === 1 ? " is" : "s are"} no longer in the active roster.
          </p>
        ) : null}
        {snapshot.errors.length > 0 ? (
          <p className="mt-2 text-[length:var(--text-xs)] text-[var(--text-muted)]" role="status">
            Some capability summaries are unavailable; familiar details remain accessible.
          </p>
        ) : null}
      </header>
      <div className="familiar-scope-overview mx-4 mb-4" role="list" aria-label={title}>
        {familiars.map((familiar) => {
          const summary = familiarCapabilitySummary(familiar, snapshot);
          const activeSessions = familiar.active_sessions ?? 0;
          return (
            <div key={familiar.id} role="listitem">
              <button
                type="button"
                className="familiar-scope-overview__row focus-ring group grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-3 py-3 text-left"
                aria-label={`View ${familiar.display_name} familiar details`}
                onClick={() => onSelect(familiar.id)}
              >
                <span className="familiar-scope-overview__avatar" aria-hidden="true">
                  <FamiliarAvatar familiar={familiar} size="lg" />
                </span>
                <span className="min-w-0">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate font-mono text-[length:var(--text-base)] font-semibold text-[var(--text-primary)]">{familiar.display_name}</span>
                    <span className="inline-flex items-center gap-1 text-[length:var(--text-2xs)] text-[var(--text-muted)]">
                      <span className={`h-1.5 w-1.5 rounded-full ${daemonRunning ? "bg-[var(--accent-presence)]" : "bg-[var(--text-muted)]"}`} aria-hidden />
                      {daemonRunning ? "online" : "offline"}
                    </span>
                  </span>
                  <span className="mt-1 block truncate text-[length:var(--text-xs)] text-[var(--text-secondary)]">
                    {familiar.role || "No role"} · {summary.runtime}
                  </span>
                  <span className="familiar-scope-overview__metrics mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[length:var(--text-2xs)] uppercase tracking-wider text-[var(--text-muted)]">
                    <span>{summary.roleCount} role{summary.roleCount === 1 ? "" : "s"}</span>
                    <span>{summary.skillCount} skill{summary.skillCount === 1 ? "" : "s"}</span>
                    <span>{summary.capabilityCount} runtime capabilit{summary.capabilityCount === 1 ? "y" : "ies"}</span>
                    {activeSessions > 0 ? <span>{activeSessions} active</span> : null}
                    {summary.installed === false || (summary.availability && summary.availability.state !== "ready") ? <span className="text-[var(--color-warning)]">runtime unavailable</span> : null}
                  </span>
                </span>
                <Icon name="ph:caret-right" width={14} className="familiar-scope-overview__caret text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ── Section tabs ─────────────────────────────────────────────────────────────

type FamiliarSectionId = "identity" | "skills" | "mcp" | "projects" | "settings";

/** A Projects handoff the page has taken from the latch or the live event.
 *  `familiarId` is whose access it is about, when the caller named one. */
type FamiliarProjectsRequest = { familiarId: string | null };

function revealPanelFocus(panel: HTMLElement | null, target: Element | null, visualViewport: { height: number; offsetTop: number }) {
  if (!panel || !(target instanceof HTMLElement) || !panel.contains(target)) return;
  const viewport = panel.getBoundingClientRect();
  const bounds = target.getBoundingClientRect();
  const top = Math.max(viewport.top, visualViewport.offsetTop);
  const bottom = Math.min(viewport.bottom, visualViewport.offsetTop + visualViewport.height);
  if (bounds.top < top) panel.scrollTop += Math.floor(bounds.top - top);
  else if (bounds.bottom > bottom) panel.scrollTop += Math.ceil(bounds.bottom - bottom);
}

function FamiliarCapabilityPanel({
  familiar,
  familiars,
  allFamiliars,
  daemonRunning,
  startOnProjects = false,
  onProjectsOpenChange,
  projectsRequest,
  onProjectsRequestHandled,
  onRosterChanged,
  onStartChat,
}: {
  familiar: ResolvedFamiliar;
  familiars: Familiar[];
  allFamiliars: ResolvedFamiliar[];
  daemonRunning?: boolean;
  /** Projects was open when the page changed familiar: keep it open. */
  startOnProjects?: boolean;
  onProjectsOpenChange?: (open: boolean) => void;
  /** Set once the page is on the familiar the request is about. */
  projectsRequest?: FamiliarProjectsRequest | null;
  onProjectsRequestHandled?: () => void;
  onRosterChanged?: () => void;
  onStartChat?: (familiarId: string) => void;
}) {
  const harnessId = familiar.harness ?? "codex";
  const snapshot = useCapabilitySnapshot(harnessId);
  // Visiting Familiar starts on Identity. Explicit Skills, Projects and Settings handoffs select their destination.
  // The one exception is a familiar switch made while Projects is open: the
  // sidebar is that console's familiar picker, so Projects stays open.
  const {
    value: section,
    select: selectSection,
    show: setSection,
  } = useSurfaceHistory<FamiliarSectionId>({ id: "familiar:capability", initial: startOnProjects ? "projects" : "identity" });
  useEffect(() => { onProjectsOpenChange?.(section === "projects"); }, [section, onProjectsOpenChange]);
  const [settingsTab, setSettingsTab] = useState<FamiliarSettingsTab | undefined>();
  const sectionTabPrefix = useId();
  const sectionTabsRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const viewport = useVisualViewport();
  const shortViewport = section === "settings" && viewport.height > 0 && viewport.height < 480;

  // The keyboard scrolls the page to the field being typed in. Closing it goes
  // back to where the page was. Declared first, so it reads the place in time.
  const placeBeforeKeyboard = useRef<number | null>(null);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    if (shortViewport) {
      placeBeforeKeyboard.current = panel.scrollTop;
    } else if (placeBeforeKeyboard.current !== null) {
      panel.scrollTop = placeBeforeKeyboard.current;
      placeBeforeKeyboard.current = null;
    }
  }, [shortViewport]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || !shortViewport) return;
    const fit = () => {
      // Safari's keyboard shrinks the visual viewport, not the CSS viewport.
      // Bound one outer scroller so all chrome and fields stay reachable.
      const available = Math.max(0, viewport.offsetTop + viewport.height - panel.getBoundingClientRect().top);
      panel.style.maxHeight = `${available}px`;
      revealPanelFocus(panel, document.activeElement, viewport);
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(panel.parentElement ?? panel);
    return () => { observer?.disconnect(); panel.style.removeProperty("max-height"); };
  }, [shortViewport, viewport.height, viewport.offsetTop]);

  // On a phone the whole page scrolls, so a link halfway down one section would
  // open the next one halfway down too.
  useLayoutEffect(() => { panelRef.current?.scrollTo?.(0, 0); }, [section]);

  useEffect(() => {
    const openSkills = () => { if (consumeSkillsTabPending()) setSection("skills"); };
    openSkills();
    window.addEventListener(CHAT_OPEN_SKILLS_EVENT, openSkills);
    return () => window.removeEventListener(CHAT_OPEN_SKILLS_EVENT, openSkills);
  }, [setSection]);

  useEffect(() => {
    const openConnectors = () => { if (consumeConnectorsTabPending()) setSection("mcp"); };
    openConnectors();
    window.addEventListener(FAMILIAR_OPEN_CONNECTORS_EVENT, openConnectors);
    return () => window.removeEventListener(FAMILIAR_OPEN_CONNECTORS_EVENT, openConnectors);
  }, [setSection]);

  useEffect(() => {
    const target = consumeFamiliarSettingsPending();
    if (!target) return;
    // `projects` was a Settings tab once. It is a section of this page now.
    if (target.tab === "projects") {
      setSection("projects");
      return;
    }
    setSection("settings");
    setSettingsTab(target.tab);
  }, [setSection]);

  const openProjectsSection = useCallback(() => setSection("projects"), [setSection]);

  // A Projects handoff rides a mode change the Workspace already recorded, so
  // it lands with `show` and costs one Back press, not two.
  useEffect(() => {
    if (!projectsRequest) return;
    setSection("projects");
    onProjectsRequestHandled?.();
  }, [projectsRequest, setSection, onProjectsRequestHandled]);

  const data = useMemo(
    () =>
      deriveFamiliarSectionData({
        familiar,
        roles: snapshot.roles,
        localSkills: snapshot.localSkills,
        harnessCapabilities: snapshot.harnessCapabilities,
        harnesses: snapshot.harnesses,
        errors: snapshot.errors,
        daemonRunning,
      }),
    [familiar, snapshot, daemonRunning],
  );

  useLayoutEffect(() => {
    const band = sectionTabsRef.current;
    if (!band) return;
    // Keep the keyboard exploration target (or selected destination) visible
    // after a pane resize. Scroll only this strip, leaving focus and the editor
    // position untouched. The shared tabs activate separately from arrow focus.
    const revealCurrent = () => {
      const current = band.querySelector<HTMLElement>('[role="tab"]:focus')
        ?? band.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      if (!current || band.clientWidth === 0) return;
      // The tablist scrolls inside the band once its tabs outgrow the pane, so
      // move whichever of the two is clipping the tab.
      for (const scroller of [current.closest<HTMLElement>('[role="tablist"]'), band]) {
        if (!scroller) continue;
        const viewport = scroller.getBoundingClientRect();
        const target = current.getBoundingClientRect();
        if (target.left < viewport.left) scroller.scrollLeft += target.left - viewport.left;
        else if (target.right > viewport.right) scroller.scrollLeft += target.right - viewport.right;
      }
    };
    revealCurrent();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(revealCurrent);
    observer.observe(band);
    return () => observer.disconnect();
  }, [section, snapshot.loading, data.skillCount]);

  // Identity and Skills wait on the capability snapshot. The others own their
  // fetches, so switching to them never shows a stale shimmer.
  const sectionNeedsSnapshot = section === "identity" || section === "skills";

  return (
    <div ref={panelRef} className="familiar-tab__main" data-short-viewport={shortViewport ? "true" : undefined}
      onFocusCapture={event => { if (shortViewport) revealPanelFocus(panelRef.current, event.target, viewport); }}>
      <div className="familiar-studio-crown-field"><CovenMark className="familiar-studio-crown" /></div>
      <div ref={sectionTabsRef} className="familiar-tab__tabs">
        <PageTabs<FamiliarSectionId>
          items={[
            { id: "identity", label: "Identity" },
            { id: "skills", label: "Skills", count: snapshot.loading ? undefined : data.skillCount },
            { id: "mcp", label: "Connectors" },
            { id: "projects", label: "Projects" },
            { id: "settings", label: "Studio" },
          ]}
          value={section}
          onChange={selectSection}
          idPrefix={sectionTabPrefix}
          ariaLabel="Familiar sections"
        />
      </div>

      {/* Studio and Projects are wide editors of their own: the hero keeps
          the name and drops the binding controls to leave them the room. */}
      <FamiliarIdentityHero
        familiar={familiar}
        harnesses={snapshot.harnesses}
        daemonRunning={daemonRunning}
        onStartChat={onStartChat}
        settingsOpen={section === "settings" || section === "projects"}
        showDescription={section !== "identity"}
      />

      {sectionNeedsSnapshot && snapshot.errors.length > 0 ? (
        <DisclosurePanel summary="Some familiar data is unavailable" preview={`${snapshot.errors.length} ${snapshot.errors.length === 1 ? "notice" : "notices"}`}>
          <ul className="familiar-capability-notices">
            {Array.from(new Set(snapshot.errors)).map(message => <li key={message}>{message}</li>)}
          </ul>
        </DisclosurePanel>
      ) : null}

      <div className="familiar-tab__section" data-section={section} role="tabpanel" id={`${sectionTabPrefix}-panel-${section}`} aria-labelledby={`${sectionTabPrefix}-tab-${section}`}>
        {sectionNeedsSnapshot && snapshot.loading ? (
          <div aria-hidden>
            <SkeletonRows count={6} className="p-3" />
          </div>
        ) : (
          <>
            {section === "identity" ? <FamiliarIdentitySection data={data} rolesAvailable={snapshot.rolesAvailable} /> : null}
            {section === "skills" ? <FamiliarSkillsSection data={data} /> : null}
            {section === "mcp" ? <FamiliarMcpSection data={data} /> : null}
          </>
        )}
        {section === "projects" ? (
          // This page names the familiar and the sidebar switches it, so the
          // console is locked to that familiar and shows no picker of its own.
          <ProjectsView familiars={familiars} activeFamiliarId={familiar.id} lockFamiliar />
        ) : null}
        {section === "settings" ? (
          <FamiliarSettingsSection
            familiar={familiar}
            familiars={familiars}
            allFamiliars={allFamiliars}
            initialTab={settingsTab}
            onOpenProjects={openProjectsSection}
            onRosterChanged={onRosterChanged}
            scrollWithPanel={shortViewport}
          />
        ) : null}
      </div>
    </div>
  );
}

// ── Roster sections ──────────────────────────────────────────────────────────

type FamiliarRosterSectionId = "familiars" | "projects";

/**
 * The page when it is not on one familiar: all of them, a subset, or none
 * summoned yet. Projects stays reachable here, with its own familiar picker,
 * because there is no page familiar to lock it to.
 */
function FamiliarRosterSections({
  familiars,
  startOnProjects,
  onProjectsOpenChange,
  projectsRequest,
  onProjectsRequestHandled,
  children,
}: {
  familiars: Familiar[];
  startOnProjects: boolean;
  onProjectsOpenChange: (open: boolean) => void;
  projectsRequest: FamiliarProjectsRequest | null;
  onProjectsRequestHandled: () => void;
  children: ReactNode;
}) {
  const {
    value: section,
    select: selectSection,
    show: setSection,
  } = useSurfaceHistory<FamiliarRosterSectionId>({ id: "familiar:roster", initial: startOnProjects ? "projects" : "familiars" });
  useEffect(() => { onProjectsOpenChange(section === "projects"); }, [section, onProjectsOpenChange]);
  const [projectsFamiliarId, setProjectsFamiliarId] = useState<string | null>(null);
  const tabPrefix = useId();

  useEffect(() => {
    if (!projectsRequest) return;
    setProjectsFamiliarId(projectsRequest.familiarId);
    setSection("projects");
    onProjectsRequestHandled();
  }, [projectsRequest, setSection, onProjectsRequestHandled]);

  return (
    <section className="chat-familiar-view familiar-roster flex h-full min-h-0 flex-col" aria-label="Familiars">
      <div className="familiar-tab__tabs familiar-roster__tabs">
        <PageTabs<FamiliarRosterSectionId>
          items={[
            { id: "familiars", label: "Familiars" },
            { id: "projects", label: "Projects" },
          ]}
          value={section}
          onChange={selectSection}
          idPrefix={tabPrefix}
          ariaLabel="Familiar sections"
        />
      </div>
      <div className="familiar-roster__panel" data-section={section} role="tabpanel" id={`${tabPrefix}-panel-${section}`} aria-labelledby={`${tabPrefix}-tab-${section}`}>
        {section === "projects"
          ? <ProjectsView familiars={familiars} activeFamiliarId={projectsFamiliarId} />
          : children}
      </div>
    </section>
  );
}

// ── Surface ──────────────────────────────────────────────────────────────────

/**
 * Capability data, identity, and section rendering for the chat Familiar
 * surface. The public ChatFamiliarView module keeps the historic import path
 * stable while this module owns the complete capability boundary.
 */
export function ChatFamiliarCapabilities({
  familiar,
  familiars,
  selectedFamiliarIds,
  familiarsLoaded = true,
  familiarsError,
  daemonRunning,
  onRetryFamiliars,
  onStartCoven,
  onCreateFamiliar,
  onOpenOnboarding,
  onFamiliarScopeChange,
  onStartChat,
  onRosterChanged,
}: {
  familiar: Familiar | null;
  familiars: Familiar[];
  selectedFamiliarIds: ReadonlySet<string>;
  familiarsLoaded?: boolean;
  familiarsError?: string | null;
  daemonRunning?: boolean;
  onRetryFamiliars?: () => void;
  onStartCoven?: () => Promise<unknown>;
  onCreateFamiliar?: () => void;
  onOpenOnboarding?: () => void;
  onFamiliarScopeChange: (id: string | null, opts?: { preserveSurface?: boolean }) => void;
  onStartChat?: (familiarId: string) => void;
  onRosterChanged?: () => void;
}) {
  const resolvedFamiliars = useResolvedFamiliars(familiars, { includeArchived: true });
  const selectableFamiliars = resolvedFamiliars.filter((item) => !item.archived);
  const selectedFamiliar = familiar
    ? resolvedFamiliars.find((item) => item.id === familiar.id) ?? null
    : null;

  const state = deriveFamiliarTabState({
    familiars: selectableFamiliars,
    selectedIds: selectedFamiliarIds,
    selectedFamiliar,
    loaded: familiarsLoaded,
    error: familiarsError,
  });

  // Every Projects entry point (⌘9, /projects, global search, the Board
  // inspector, a refused send) lands here. They fire from surfaces where this
  // page is not mounted, so the retained latch is consumed on mount and the
  // event covers a page that is already open. The request is held until a
  // state that can show Projects is on screen: a roster still loading, or one
  // that failed to load, keeps it.
  const [projectsRequest, setProjectsRequest] = useState<FamiliarProjectsRequest | null>(null);
  useEffect(() => {
    const open = (event?: Event) => {
      const pending = consumeFamiliarProjectsPending();
      if (!pending && !event) return;
      const detail = (event as CustomEvent<{ familiarId?: string | null }> | undefined)?.detail;
      setProjectsRequest({ familiarId: pending?.familiarId ?? detail?.familiarId ?? null });
    };
    open();
    window.addEventListener(FAMILIAR_OPEN_PROJECTS_EVENT, open);
    return () => window.removeEventListener(FAMILIAR_OPEN_PROJECTS_EVENT, open);
  }, []);
  const clearProjectsRequest = useCallback(() => setProjectsRequest(null), []);
  // Whether Projects is the section on screen, across the shells below. The
  // sidebar is the only familiar switcher, and on Projects it stands in for
  // the console's own picker: changing familiar there must show the next
  // familiar's access, not send the person back to Identity to reopen it.
  const [projectsOpen, setProjectsOpen] = useState(false);
  // Whose access the request is about, when that familiar can be shown.
  const requestedFamiliarId = projectsRequest?.familiarId
    && selectableFamiliars.some((item) => item.id === projectsRequest.familiarId)
    ? projectsRequest.familiarId
    : null;
  const pageFamiliarId = state.kind === "single" ? state.familiar.id : null;
  // A refused chat can belong to a different familiar from the one the page is
  // on (#6451). Grants shown here are always the page familiar's, so the page
  // moves to that familiar first and opens Projects once it is there.
  useEffect(() => {
    if (requestedFamiliarId && pageFamiliarId && requestedFamiliarId !== pageFamiliarId) {
      onFamiliarScopeChange(requestedFamiliarId, { preserveSurface: true });
    }
  }, [requestedFamiliarId, pageFamiliarId, onFamiliarScopeChange]);

  if (state.kind === "loading") {
    return (
      <section
        className="chat-familiar-view h-full min-h-0 px-4 py-5"
        aria-label="Loading familiars"
        role="status"
      >
        <span className="sr-only">Loading familiar roster</span>
        <SkeletonRows count={4} />
      </section>
    );
  }

  if (state.kind === "error") {
    return (
      <section className="chat-familiar-view flex h-full min-h-0 flex-col items-center justify-center gap-3 px-6 py-8 text-center" aria-label="Familiar roster unavailable" role="alert">
        <Icon name="ph:plugs" width={22} className="text-[var(--text-muted)]" aria-hidden />
        <div>
          <h2 className="text-[length:var(--text-base)] font-medium text-[var(--text-secondary)]">Can&apos;t reach your familiars</h2>
          <p className="mt-1 max-w-[38ch] text-[length:var(--text-xs)] leading-relaxed text-[var(--text-muted)]">
            {onStartCoven
              ? "Coven isn’t running on this computer. Your familiars are safe. Start it to load them."
              : "Your roster could not be loaded. Your familiars are safe; retry when the daemon is available."}
          </p>
          <span className="sr-only">{state.message}</span>
        </div>
        <RosterRecoveryButton onStartCoven={onStartCoven} onRetry={onRetryFamiliars} />
      </section>
    );
  }

  if (state.kind === "empty") {
    return (
      <FamiliarRosterSections familiars={familiars} startOnProjects={projectsOpen} onProjectsOpenChange={setProjectsOpen} projectsRequest={projectsRequest} onProjectsRequestHandled={clearProjectsRequest}>
      <section className="chat-familiar-view flex h-full min-h-0 flex-col items-center justify-center gap-3 px-6 py-8 text-center" aria-label="Empty familiar roster">
        <Icon name="ph:sparkle" width={22} className="text-[var(--text-muted)]" aria-hidden />
        <div>
          <h2 className="text-[length:var(--text-base)] font-medium text-[var(--text-secondary)]">Summon your first familiar</h2>
          <p className="mt-1 max-w-[38ch] text-[length:var(--text-xs)] leading-relaxed text-[var(--text-muted)]">
            A familiar has its own identity, memory, roles, skills, and runtime. Create one to begin.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onCreateFamiliar ? (
            <button type="button" onClick={onCreateFamiliar} className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-md cave-action-primary px-3 text-[length:var(--text-xs)] font-medium">
              <Icon name="ph:magic-wand-fill" width={13} aria-hidden /> Summon familiar
            </button>
          ) : null}
          {onOpenOnboarding ? (
            <button type="button" onClick={onOpenOnboarding} className="focus-ring inline-flex min-h-9 items-center rounded-md border border-[var(--border-hairline)] px-3 text-[length:var(--text-xs)] text-[var(--text-secondary)]">
              Run full setup
            </button>
          ) : null}
        </div>
      </section>
      </FamiliarRosterSections>
    );
  }

  if (state.kind === "unavailable") {
    return (
      <section className="chat-familiar-view flex h-full min-h-0 flex-col items-center justify-center gap-3 px-6 py-8 text-center" aria-label="Selected familiars unavailable" role="status">
        <Icon name="ph:warning-circle" width={22} className="text-[var(--text-muted)]" aria-hidden />
        <div>
          <h2 className="text-[length:var(--text-base)] font-medium text-[var(--text-secondary)]">Selected familiar unavailable</h2>
          <p className="mt-1 max-w-[40ch] text-[length:var(--text-xs)] leading-relaxed text-[var(--text-muted)]">
            The saved scope references {state.selectedIds.length === 1 ? "a familiar that is" : "familiars that are"} no longer in the active roster.
          </p>
        </div>
        <button type="button" onClick={() => onFamiliarScopeChange(null, { preserveSurface: true })} className="focus-ring inline-flex min-h-9 items-center rounded-md cave-action-primary px-3 text-[length:var(--text-xs)] font-medium">
          View all familiars
        </button>
      </section>
    );
  }

  if (state.kind === "all" || state.kind === "subset") {
    return (
      <FamiliarRosterSections familiars={familiars} startOnProjects={projectsOpen} onProjectsOpenChange={setProjectsOpen} projectsRequest={projectsRequest} onProjectsRequestHandled={clearProjectsRequest}>
        <FamiliarScopeOverview
          kind={state.kind}
          familiars={state.familiars}
          missingCount={state.kind === "subset" ? state.missingIds.length : 0}
          daemonRunning={daemonRunning}
          rosterWarning={state.rosterWarning}
          onRetry={onRetryFamiliars}
          onSelect={(id) => onFamiliarScopeChange(id, { preserveSurface: true })}
        />
      </FamiliarRosterSections>
    );
  }

  // The tab always describes the app-wide ACTIVE familiar (cave-k8b0a) — the
  // sidebar's scope dropdown is the only switching surface, so no local
  // detail selection exists to diverge from it.
  const detailFamiliar = state.familiar;

  return (
    <section
      className="chat-familiar-view familiar-tab flex h-full min-h-0 flex-row"
      aria-label="Familiar profile"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {state.rosterWarning ? <FamiliarRosterWarning message={state.rosterWarning} onRetry={onRetryFamiliars} /> : null}
        <FamiliarCapabilityPanel
          key={detailFamiliar.id}
          familiar={detailFamiliar}
          familiars={familiars}
          allFamiliars={resolvedFamiliars}
          daemonRunning={daemonRunning}
          startOnProjects={projectsOpen}
          onProjectsOpenChange={setProjectsOpen}
          projectsRequest={!requestedFamiliarId || requestedFamiliarId === detailFamiliar.id ? projectsRequest : null}
          onProjectsRequestHandled={clearProjectsRequest}
          onRosterChanged={onRosterChanged}
          onStartChat={onStartChat}
        />
      </div>
    </section>
  );
}
