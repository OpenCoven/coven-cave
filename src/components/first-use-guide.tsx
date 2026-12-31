"use client";

import { RosterRecoveryButton } from "@/components/roster-recovery-button";
import { Badge } from "@opencoven/ui/components/ui/badge";
import { ListRow } from "@opencoven/ui/components/ui/list-row";
import { Checkbox } from "@opencoven/ui/components/ui/checkbox";
import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { SegmentedRadioGroup } from "@opencoven/ui/components/ui/segmented-control";
import { Textarea } from "@opencoven/ui/components/ui/textarea";
import { Disclosure, DisclosureList, DisclosureSection } from "@/components/ui/disclosure";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { StandardSelect } from "@/components/ui/select";
import { DirectoryPickerModal } from "@/components/directory-picker-modal";
import { FirstUseProjectPreview } from "@/components/first-use-project-preview";
import { FirstUseAssistantPicker, SetupSummoningCircle } from "@/components/first-use-assistant-picker";
import { useAnnouncer } from "@/components/ui/live-region";
import { firstUseNudgeHidden, useFirstUse } from "@/components/first-use-provider";
import { resolveEffectiveAccess, type AccessGroupShape, type DirectGrantShape } from "@/lib/project-access-levels";
import { useProjects } from "@/lib/use-projects";
import type { Familiar } from "@/lib/types";
import type { FirstUseDefaults } from "@/lib/first-use";
import { CHAT_COMPOSER_PREFS_KEY, CHAT_COMPOSER_PREFS_CHANGED_EVENT, readChatComposerPrefs, writeChatComposerPrefs } from "@/lib/chat-composer-prefs";
import { requestOpenSetup } from "@/lib/setup-events";
import { emitProjectRegistryMutation } from "@/lib/project-registry-events";
import { PROJECT_ACCESS_CHANGED_EVENT } from "@/lib/project-access-events";
import { FIRST_USE_STARTERS } from "@/lib/first-use-starters";
import { Icon } from "@/lib/icon";
import "@/styles/first-use-guide.css";

type Permissions = { grants: DirectGrantShape[]; accessGroups: AccessGroupShape[]; supremeFamiliarId: string | null };
type AccessChoice = "read" | "full";
const familiarGuidance = [
  { label: "Before sending", icon: "ph:pencil-simple", description: "Describe the result you want and check the familiar’s project access." },
  { label: "While it runs", icon: "ph:hand-palm", description: "Review approval requests as they arrive. Stop ends the run and keeps changes already made." },
  { label: "When it finishes", icon: "ph:check-square", description: "Check the result before accepting it." },
] as const;

export function FirstUseNudge() {
  const firstUse = useFirstUse();
  const repair = firstUse.payload?.resolution.kind === "repair" ? firstUse.payload.resolution.message : null;
  const complete = firstUse.payload?.state.step === "complete";
  if (firstUseNudgeHidden(firstUse)) return null;
  const message = firstUse.error ?? (complete ? repair ?? "Your workspace is ready." : "Choose an assistant, project and access. Your progress is kept.");
  return (
    <aside className="first-use-nudge workspace-notice-surface" aria-label="Getting started">
      <Icon name={firstUse.error || repair ? "ph:warning" : "ph:sparkle"} width={16} aria-hidden />
      <span>{message}</span>
      <Button variant="ghost" size="sm" disabled={!firstUse.loaded} onClick={firstUse.openGuide}>
        {repair && complete ? "Review default context" : "Continue setup"}
      </Button>
    </aside>
  );
}

export function FirstUseGuide({ familiars: known, rosterStatus, canShow = true, onUseDefaults, onStartChat, onFamiliarsChange, onStartCoven, onOpenCommands }: {
  familiars: Familiar[]; rosterStatus: "loading" | "ready" | "failed"; canShow?: boolean;
  onUseDefaults: (defaults: FirstUseDefaults) => void;
  onStartChat?: (defaults: FirstUseDefaults, draft: string) => boolean | void | Promise<boolean | void>;
  onFamiliarsChange?: () => void;
  onStartCoven?: () => Promise<unknown>;
  onOpenCommands?: () => void;
}) {
  const firstUse = useFirstUse();
  const { payload, busy, open, mutate, refresh } = firstUse;
  const projects = useProjects({ enabled: open && canShow });
  const { announce } = useAnnouncer();
  const [view, setView] = useState<"assistant" | "project" | "chat">("assistant");
  const [summoning, setSummoning] = useState(false);
  const [summonedId, setSummonedId] = useState("");
  const [actorId, setActorId] = useState("");
  const [scope, setScope] = useState<string[]>([]);
  const [projectId, setProjectId] = useState("");
  const [accessChoice, setAccessChoice] = useState<AccessChoice | null>(null);
  const [permissions, setPermissions] = useState<Permissions | null>(null);
  const [runtime, setRuntime] = useState<{ key: string; ready: boolean; harness?: string } | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState(FIRST_USE_STARTERS[0].prompt);
  const seeded = useRef(false);
  const operation = useRef(false);
  const currentSelection = useRef("");
  const actor = known.find((entry) => entry.id === actorId);
  const project = projects.projects.find((entry) => entry.id === projectId);
  const selectionKey = JSON.stringify([actorId, projectId]);
  currentSelection.current = selectionKey;
  const disabled = busy || working;
  const stale = payload !== null && revision !== payload.state.revision;
  const accessFor = (id: string) => permissions && projectId ? resolveEffectiveAccess({ directGrants: permissions.grants, groups: permissions.accessGroups, familiarId: id, projectId }) : null;
  const effective = accessFor(actorId);
  const ready = runtime?.key === selectionKey && runtime.ready;
  const scopeReady = scope.length > 0 && scope.includes(actorId) && scope.every((id) => accessFor(id)?.level || id === actorId);

  function seed() {
    if (!payload) return;
    const state = payload.state;
    const nextActor = state.setupFamiliarId ?? state.defaults?.actingFamiliarId ?? "";
    setActorId(nextActor);
    setScope([...new Set([...(state.defaults?.familiarIds ?? []), ...(nextActor ? [nextActor] : [])])]);
    setProjectId(state.defaults?.projectId ?? ""); setRevision(state.revision); setAccessChoice(null);
    setView(state.step === "complete" && payload.resolution.kind === "ready" ? "chat" : state.step === "project" || state.defaults ? "project" : "assistant");
    setError(null);
  }
  useEffect(() => {
    if (!open || !canShow) { seeded.current = false; return; }
    if (!seeded.current && payload) { seeded.current = true; seed(); }
    // A later revision is a conflict to review, never an instruction to overwrite a draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, canShow, payload]);
  useEffect(() => {
    if (!open || !canShow || view !== "project") return;
    let cancelled = false;
    setPermissions(null);
    void fetch("/api/project-grants", { cache: "no-store", signal: AbortSignal.timeout(10_000) }).then(async (response) => {
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error ?? "Couldn't load project access. Retry.");
      if (!cancelled) setPermissions({ grants: data.grants ?? [], accessGroups: data.accessGroups ?? [], supremeFamiliarId: data.supremeFamiliarId ?? null });
    }).catch((cause) => { if (!cancelled) setError(cause instanceof Error ? cause.message : "Couldn't load access."); });
    return () => { cancelled = true; };
  }, [open, canShow, view, epoch]);
  useEffect(() => {
    if (!open || !canShow || view !== "project" || !actorId || !projectId) { setRuntime(null); return; }
    let cancelled = false;
    setRuntime(null);
    void fetch(`/api/onboarding/journey?runtimeFamiliarId=${encodeURIComponent(actorId)}&projectId=${encodeURIComponent(projectId)}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) }).then(async (response) => {
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error("Couldn't check this assistant’s runtime. Retry or open setup.");
      const own = data.runtime?.familiarId === actorId;
      if (!cancelled) setRuntime({ key: selectionKey, ready: own && data.runtime?.state === "ready", harness: own && typeof data.runtime?.harness === "string" ? data.runtime.harness : undefined });
    }).catch((cause) => { if (!cancelled) { setRuntime({ key: selectionKey, ready: false }); setError(cause instanceof Error ? cause.message : "Couldn't check the runtime."); } });
    return () => { cancelled = true; };
  }, [open, canShow, view, actorId, projectId, selectionKey, epoch]);

  function selectActor(id: string) { setActorId(id); setScope((ids) => payload?.state.defaults ? [...new Set([...ids, id])] : [id]); setAccessChoice(null); setError(null); }
  useEffect(() => {
    if (!open || known.length) setSummonedId("");
  }, [open, known.length]);
  async function chooseAssistant(id = actorId) {
    if (!known.some(entry => entry.id === id) || stale || disabled || operation.current) return;
    operation.current = true;
    setWorking(true);
    try { if (await mutate({ kind: "choose-assistant", familiarId: id }, revision)) { setRevision(revision + 1); setView("project"); announce("Choose a project and review access."); } }
    finally { operation.current = false; setWorking(false); }
  }
  async function addFolder(root: string, name: string) {
    const existing = projects.projects.find((entry) => entry.root === root);
    const added = existing ?? await projects.createProjectOrThrow(name, root);
    setProjectId(added.id); setAccessChoice(null); setPickerOpen(false);
    announce(`${added.name} selected. Review access before continuing.`);
  }
  async function createStarter() {
    if (operation.current) return;
    operation.current = true;
    setWorking(true); setError(null);
    try {
      const response = await fetch("/api/onboarding/journey", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "starter" }) });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error ?? "Couldn't create the starter folder.");
      await addFolder(data.root, data.name);
    } catch (cause) { projects.reload(); setError(cause instanceof Error ? cause.message : "Couldn't create the starter folder."); }
    finally { operation.current = false; setWorking(false); }
  }
  async function saveProject() {
    if (!project || !actor || !accessChoice || !effective || !scopeReady || !ready || stale || disabled || operation.current) return;
    operation.current = true;
    const key = selectionKey, choice = accessChoice;
    const defaults = { projectId, familiarIds: [...scope], actingFamiliarId: actorId };
    let nextRevision = revision;
    setWorking(true); setError(null);
    try {
      if (!effective.level || (choice === "full" && effective.level !== "write")) {
        const response = await fetch("/api/project-grants", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ targetFamiliarId: actorId, projectId, access: choice === "full" ? "write" : "read", expectedAccess: effective.direct ?? null }) });
        const data = await response.json();
        if (!response.ok || !data.ok) { setAccessChoice(null); setEpoch((value) => value + 1); throw new Error(data.error ?? "Project access changed. Review it before trying again."); }
        emitProjectRegistryMutation();
        window.dispatchEvent(new CustomEvent(PROJECT_ACCESS_CHANGED_EVENT, { detail: { projectId } }));
      }
      if (currentSelection.current !== key) throw new Error("The selection changed. Review access for the current project.");
      if (payload?.state.version !== 2 || payload.state.setupFamiliarId !== actorId) {
        if (!await mutate({ kind: "choose-assistant", familiarId: actorId }, nextRevision)) return;
        nextRevision++; setRevision(nextRevision);
      }
      const storage = window.localStorage, previous = readChatComposerPrefs(storage);
      const reviewed = { ...previous, permissionMode: choice };
      writeChatComposerPrefs(storage, reviewed);
      if (JSON.parse(storage.getItem(CHAT_COMPOSER_PREFS_KEY) ?? "null")?.permissionMode !== choice) throw new Error("Couldn't save your access choice. Enable local storage, then retry.");
      window.dispatchEvent(new Event(CHAT_COMPOSER_PREFS_CHANGED_EVENT));
      if (!await mutate({ kind: "finish-setup", defaults, permissionMode: choice }, nextRevision)) {
        if (JSON.stringify(readChatComposerPrefs(storage)) === JSON.stringify(reviewed)) writeChatComposerPrefs(storage, previous);
        window.dispatchEvent(new Event(CHAT_COMPOSER_PREFS_CHANGED_EVENT)); return;
      }
      setRevision(nextRevision + 1); setView("chat"); setEpoch((value) => value + 1); onUseDefaults(defaults);
      announce("Your workspace is ready. Choose a starter or write your own request.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn't save setup. Your selections are kept."); }
    finally { operation.current = false; setWorking(false); }
  }
  async function openChat() {
    if (!payload?.state.defaults || payload.resolution.kind !== "ready" || disabled || stale || operation.current) return;
    operation.current = true;
    setWorking(true);
    try {
      const result = await onStartChat?.(payload.state.defaults, draft);
      if (result !== false) firstUse.closeGuide();
      else setError("Couldn't open this context. Refresh the saved setup and try again; your draft is kept.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Couldn't open Chat. Your draft is kept."); }
    finally { operation.current = false; setWorking(false); }
  }
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousView = useRef(view);
  useEffect(() => {
    if (open && canShow && view !== previousView.current) {
      headingRef.current?.focus({ preventScroll: true });
      headingRef.current?.closest(".first-use-scroll")?.scrollTo({ top: 0 });
    }
    previousView.current = view;
  }, [open, canShow, view]);
  const step = view === "assistant" ? 1 : view === "project" ? 2 : 3;
  // Which way the step body slides in: forward from the inline end, back from the start.
  const [travel, setTravel] = useState<{ view: typeof view; step: number; direction: "forward" | "back" }>({ view, step, direction: "forward" });
  if (travel.view !== view) setTravel({ view, step, direction: step < travel.step ? "back" : "forward" });
  const starterProject = projects.projects.find((entry) => entry.root === payload?.starterRoot);
  const grantNeeded = effective && (!effective.level || (accessChoice === "full" && effective.level !== "write"));
  const accessLabel = accessChoice === "full" ? "Full" : "Read";
  const message = error || firstUse.error;
  const timedOut = Boolean(message && /timed?\s*out|timeout/i.test(message));
  const actorName = known.find((entry) => entry.id === payload?.state.defaults?.actingFamiliarId)?.display_name ?? payload?.state.defaults?.actingFamiliarId;
  const rosterNotice = rosterStatus === "failed" ? onStartCoven ? "Coven isn’t running on this computer. Start it to load your familiars." : "Couldn’t load your familiars." : summonedId ? "Waiting for your summoned familiar to appear in the roster." : null;
  const hasPicker = known.length > 0 || (rosterStatus === "ready" && !summonedId);
  const stepLabels = ["Connect an assistant", "Choose a project", "Start a conversation"];
  if (summoning && open && canShow) return <SetupSummoningCircle open existingIds={known.map(entry => entry.id)} onCreated={setSummonedId} onClose={() => { setSummoning(false); onFamiliarsChange?.(); }} />;
  return <Modal open={open && canShow} onClose={firstUse.closeGuide} cycleTabFocus wide ariaLabel="Get started with Cave" dismissOnBackdrop={!disabled} dismissOnEscape={!disabled}>
    <div className="first-use-guide">
      <header className="first-use-header">
        <div className="first-use-header-row">
          <strong><Icon name="ph:compass" width={20} aria-hidden />Workspace setup</strong>
          <div className="first-use-header-actions">
            <Button variant="ghost" size="sm" leadingIcon="ph:eye-slash" title="Hide automatic workspace setup"
              aria-label="Hide automatic workspace setup" disabled={disabled} onClick={firstUse.suppressGuide}>Hide</Button>
            <Button variant="ghost" size="sm" aria-label="Close" title="Close setup" disabled={disabled} onClick={firstUse.closeGuide}><Icon name="ph:x" width={16} aria-hidden /></Button>
          </div>
        </div>
        {/* The stepper band (#6788): a mark per step with its name beneath,
            joined by connectors that fill as each step completes. */}
        <ol className="first-use-progress" aria-label="Setup progress">
          {stepLabels.map((label, index) => (
            <li key={label} data-complete={step > index + 1} aria-current={step === index + 1 ? "step" : undefined}>
              <span className="first-use-progress-step">
                <span className="first-use-progress-mark" aria-hidden>{step > index + 1 ? <Icon name="ph:check" width={12} /> : index + 1}</span>
                <span className="sr-only">{step > index + 1 ? "Completed: " : ""}{label}</span>
                <span className="first-use-progress-name" aria-hidden>{["Assistant", "Project", "Conversation"][index]}</span>
              </span>
              {index < stepLabels.length - 1 ? <span className="first-use-progress-bar" aria-hidden /> : null}
            </li>
          ))}
        </ol>
      </header>
      <div className="first-use-scroll">
      {message && (
        <div role="alert" className="first-use-error first-use-error--retry">
          <Icon name="ph:warning-circle" width={18} aria-hidden />
          <div><p>{timedOut ? "Cave took too long to respond." : message}</p>
            {timedOut && <Disclosure className="first-use-diagnostic" summary="Details" preview="Server timeout"><DisclosureSection><code>{message}</code></DisclosureSection></Disclosure>}
          </div>
          <Button variant="secondary" size="sm" disabled={disabled} onClick={() => { setError(null); setEpoch((value) => value + 1); void refresh(); }}>Retry</Button>
        </div>
      )}
      {!payload ? !firstUse.error && !error ? <p role="status">Restoring setup…</p> : null : <>
        {stale ? <div role="alert" className="first-use-error"><p>Setup changed in another window. Reload the saved choices before continuing.</p><Button onClick={() => { seed(); setEpoch((value) => value + 1); announce("Loaded saved setup. Review your choices."); }}>Reload saved context</Button></div> : null}
        {payload.resolution.kind === "repair" && payload.resolution.reason !== "missing" ? <p role="alert" className="first-use-error">{payload.resolution.message}</p> : null}
        <div key={view} className="first-use-stage" data-step={view} data-travel={travel.direction} data-has-project={Boolean(project)}>
          <div className="first-use-form">
            <div className="first-use-intro">
              <h1 ref={headingRef} tabIndex={-1}>{view === "assistant" ? "Choose a familiar" : view === "project" ? "Choose a project" : "Your first message"}</h1>
              <p className="first-use-lede">{view === "assistant" ? (known.length ? "Choose who to work with on your project." : (hasPicker ? "Summon your first familiar, then choose it here." : "Choose an existing familiar to continue workspace setup.")) : view === "project" ? actor ? `Choose a folder for ${actor.display_name}, then review access.` : "Choose a folder, then review access." : "Write a request or choose a starting point below."}</p>
            </div>
            {view === "assistant" && (hasPicker ?
              <FirstUseAssistantPicker familiars={known} selectedId={actorId} busy={disabled || stale} onSelect={id => { selectActor(id); void chooseAssistant(id); }} onSummon={() => setSummoning(true)} /> :
              rosterNotice ? <div className="first-use-error"><p role="status">{rosterNotice}</p><RosterRecoveryButton onStartCoven={rosterStatus === "failed" ? onStartCoven : undefined} onRetry={onFamiliarsChange} /></div> :
              <p role="status">Checking for familiars…</p>)}
            {view === "project" ? <>
              {projects.projects.length > 0 || projectId ? <div className="first-use-project-field">
                <label className="first-use-field" htmlFor="first-use-project">Saved projects</label>
                <StandardSelect id="first-use-project" label="Saved projects" className="first-use-select" value={projectId} placeholder="Choose a project…" onChange={(id) => { setProjectId(id); setAccessChoice(null); setError(null); }} disabled={disabled || projects.loading} options={[
                ...(projectId && !project ? [{ value: projectId, label: "Saved project unavailable", disabled: true }] : []), ...projects.projects.map((entry) => ({ value: entry.id, label: entry.name, detail: entry.root })),
              ]} />
              </div> : projects.loading ? <p role="status">Loading projects…</p> : null}
              <div className="first-use-project-options">
                <Button variant="secondary" onClick={() => setPickerOpen(true)} disabled={disabled}><Icon name="ph:folder" aria-hidden />Browse folders…</Button>
                <Button variant="secondary" onClick={() => { if (starterProject) { setProjectId(starterProject.id); setAccessChoice(null); setError(null); } else { void createStarter(); } }} disabled={disabled || projects.loading || Boolean(projects.error) || Boolean(starterProject && projectId === starterProject.id)}><Icon name="ph:sparkle" aria-hidden />{starterProject ? projectId === starterProject.id ? "Starter selected" : "Use starter project" : "Create starter project"}</Button>
              </div>
              {!project && !starterProject && payload.starterRoot ? <Disclosure className="first-use-disclosure" summary="Starter folder location"><DisclosureSection><code className="first-use-path">{payload.starterRoot}</code></DisclosureSection></Disclosure> : null}
              {projects.error ? <p role="alert" className="first-use-error">{projects.error}<Button variant="ghost" onClick={projects.reload}>Retry projects</Button></p> : null}
              {!actor ? <p role="alert">The saved familiar is unavailable. Choose another assistant.</p> : project ? (
                <fieldset className="first-use-access">
                  <legend>How can {actor.display_name} work here?</legend>
                  <SegmentedRadioGroup<AccessChoice>
                    key={selectionKey}
                    aria-label={`Project access for ${actor.display_name}`}
                    name="setup-access"
                    required
                    equalWidth
                    className="w-full"
                    value={accessChoice}
                    onValueChange={setAccessChoice}
                    disabled={disabled || !effective || stale}
                    options={[
                      { value: "read", label: <span className="grid gap-1 py-1"><strong>Read</strong><span className="text-xs font-normal">Explore files. Suggest next steps.</span></span> },
                      { value: "full", label: <span className="grid gap-1 py-1"><strong>Full</strong><span className="text-xs font-normal">Read, create, edit, and delete files.</span></span> },
                    ]}
                  />
                </fieldset>
              ) : null}
              {project && actor ? <p className="first-use-fine">{effective ? `Existing project grant: ${effective.level === "write" ? "Full" : effective.level === "read" ? "Read" : "None"}${effective.groups.length ? ` through ${effective.groups.map((entry) => entry.groupName).join(", ")}` : ""}. ` : "Loading project access… "}{accessChoice === "read" ? "New chats use Read only; existing grants remain visible and unchanged." : accessChoice === "full" ? "Full permits file changes in this folder, subject to runtime and approval controls." : "Choosing a project grants no access."}</p> : null}
              {actor && project && runtime?.key === selectionKey && !runtime.ready ? (
                // #6857: Cave installs, updates and signs in the Antigravity
                // CLI from its own Settings page, not from Cave's setup.
                runtime.harness === "agy"
                  ? <p role="alert">The Antigravity CLI isn’t ready for this assistant. Install it, update it or sign in from Settings. <Button variant="ghost" onClick={() => window.location.assign("/settings#agy")}>Open Antigravity CLI settings</Button></p>
                  : <p role="alert">This assistant’s runtime is unavailable. <Button variant="ghost" onClick={() => requestOpenSetup()}>Open setup</Button></p>
              ) : null}
              {project && <Disclosure className="first-use-disclosure" summary="Project access details" preview={accessChoice === "full" ? "Full access" : accessChoice === "read" ? "Read access" : "Awaiting choice"}>
                <DisclosureSection>
                  <p>Only {project?.name ?? "the selected project"}, until you revoke it in Projects. Your runtime’s approval and network controls still apply.</p>
                </DisclosureSection>
              </Disclosure>}
              <Disclosure className="first-use-disclosure" summary="Familiar scope and defaults" preview={`${scope.length} selected`}>
                <DisclosureSection>
                  <p>Saved scope is retained. Choose which familiars belong to this default; existing chats keep their own context.</p>
                  {[...new Set([...scope, ...known.map((entry) => entry.id)])].map((id) => (
                    <Checkbox
                      key={id}
                      className="first-use-scope"
                      checked={scope.includes(id)}
                      disabled={disabled || id === actorId}
                      onCheckedChange={(checked) => setScope((ids) => checked ? [...ids, id] : ids.filter((entry) => entry !== id))}
                    >
                      <span>
                        {known.find((entry) => entry.id === id)?.display_name ?? `Unavailable familiar ${id}`}
                        {scope.includes(id) && !accessFor(id)?.level && id !== actorId ? " · review project access in Projects" : ""}
                      </span>
                    </Checkbox>
                  ))}
                </DisclosureSection>
              </Disclosure>

            </> : null}
            {view === "chat" ? <>
              <div className="first-use-context-summary">
                <dl>
                  <div><dt>Project</dt><dd>{project?.name ?? payload.project?.name ?? "Saved project"}</dd></div>
                  <div><dt>Familiar</dt><dd>{actorName}</dd></div>
                  <div><dt>Access</dt><dd><Badge variant="neutral">{payload.state.permissionMode === "full" ? "Full access" : "Read only"}</Badge></dd></div>
                </dl>
                <Button variant="ghost" size="sm" title="Change project, familiar, or access" disabled={disabled} onClick={() => { setView("project"); setAccessChoice(null); }}>Edit context</Button>
              </div>
              <div className="first-use-compose">
                <label className="first-use-field" htmlFor="first-use-draft">Message draft</label>
                <Textarea id="first-use-draft" value={draft} disabled={disabled} onChange={(event) => setDraft(event.target.value)} rows={3} aria-describedby="first-use-launch-note" />
                <div className="first-use-starters" role="group" aria-label="Suggested requests">
                  {FIRST_USE_STARTERS.map((starter) => (
                    <CovenButton className="first-use-starter" variant={draft === starter.prompt ? "secondary" : "outline"} type="button" key={starter.title} disabled={disabled} aria-pressed={draft === starter.prompt} onClick={() => setDraft(starter.prompt)}>
                      <Icon name={starter.icon} width={18} aria-hidden />
                      <strong>{starter.title}</strong>
                      {draft === starter.prompt && <Icon className="first-use-starter-check" name="ph:check" width={14} aria-hidden />}
                    </CovenButton>
                  ))}
                </div>
              </div>
            </> : null}
          </div>
          {view === "project" && project ? <aside className="first-use-preview" aria-label="Project preview">
            <FirstUseProjectPreview key={project.id} name={project.name} root={project.root} />
            <div className="first-use-preview-note"><Icon name="ph:seal-check" aria-hidden /><p>{accessChoice === "full" ? `Review Full access for ${actor?.display_name ?? "your familiar"} to this folder before continuing.` : accessChoice === "read" ? "Read mode lets you explore and get suggestions without file modifications." : "You choose how your familiar can work in this folder."}</p></div>
          </aside> : null}
        </div>
        <Disclosure
          className="first-use-method"
          summary={<><Icon name="ph:book-open" width={16} aria-hidden /><span>Working with familiars</span></>}
          preview={<Badge variant="neutral">{familiarGuidance.length} steps</Badge>}
        >
          <DisclosureList className="first-use-help" aria-label="Working with familiars" role="list">
            {familiarGuidance.map(({ label, icon, description }) => (
              <ListRow key={label} className="items-start gap-3 rounded-none hover:bg-transparent">
                <span className="first-use-help-icon"><Icon name={icon} width={16} aria-hidden /></span>
                <div><strong>{label}</strong><p>{description}</p></div>
              </ListRow>
            ))}
          </DisclosureList>
        </Disclosure>
      </>}
      </div>
      {payload && (view !== "assistant" || actor) && <footer className="first-use-footer" data-step={view}>
        {view === "assistant" ? <>
          <span className="first-use-fine">{actor?.display_name} selected</span>
          <Button variant="primary" disabled={disabled || !actor || stale} onClick={() => void chooseAssistant()}>Choose a project<Icon name="ph:arrow-right" width={16} aria-hidden /></Button>
        </> : view === "project" ? <>
          <Button variant="ghost" size="sm" leadingIcon="ph:arrow-left" onClick={() => { setView("assistant"); setAccessChoice(null); }} disabled={disabled}>Back to assistants</Button>
          <div className="first-use-next">
            {actor && project && runtime?.key !== selectionKey && <span role="status">Checking runtime…</span>}
            <Button variant="primary" disabled={disabled || stale || !project || !actor || !accessChoice || !effective || !scopeReady || !ready} onClick={() => void saveProject()}>{!project ? "Choose a project to continue" : !accessChoice ? "Choose access to continue" : grantNeeded ? `Allow ${accessLabel} and continue` : `Continue with ${accessLabel}`}<Icon name="ph:arrow-right" width={16} aria-hidden /></Button>
          </div>
        </> : <>
          {onOpenCommands && <Button variant="ghost" size="sm" leadingIcon="ph:terminal-window" disabled={disabled || stale} onClick={onOpenCommands} aria-label="Open command menu" title="Open command menu"><span className="first-use-command-label">Open command menu</span></Button>}
          <p className="first-use-fine" id="first-use-launch-note">Draft only<span className="sr-only">. You choose when to send.</span></p>
          <Button variant="primary" aria-describedby="first-use-launch-note" onClick={openChat} loading={working} disabled={disabled || stale || payload.resolution.kind !== "ready" || !draft.trim()} trailingIcon={working ? undefined : "ph:arrow-right"}>{working ? "Opening draft…" : "Open in Chat"}</Button>
        </>}
      </footer>}
    </div>
    {pickerOpen ? <DirectoryPickerModal open onClose={() => setPickerOpen(false)} onSelect={(root) => { setWorking(true); setError(null); void addFolder(root, root.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || "Project").catch((cause) => setError(cause instanceof Error ? cause.message : "Couldn't register the folder.")).finally(() => setWorking(false)); }} /> : null}
  </Modal>;
}
