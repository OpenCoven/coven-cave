"use client";

// The builder pane beside the chat (#6821): header, canvas, step inspector
// and test-run log. Every change here is the person's own edit; familiar
// changes arrive through the chat's flow-ops cards. Save and Test are the
// only ways a draft leaves this pane, and both are explicit button presses.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { IconButton } from "@/components/ui/icon-button";
import { useAnnouncer } from "@/components/ui/live-region";
import { OverflowMenu } from "@/components/ui/overflow-menu";
import { Popover, PopoverBody, PopoverItem, PopoverLabel } from "@/components/ui/popover";
import { SearchInput } from "@/components/ui/search-input";
import { copyText } from "@/lib/clipboard";
import { catalogNode, createNode, searchCatalog } from "@/lib/flow/flow-catalog";
import { flowRunBlockReason } from "@/lib/flow/flow-compile";
import {
  connect,
  disconnect,
  renameNode,
  setNodeParam,
  tidyFlowLayout,
  toggleNodeDisabled,
  type FlowDoc,
  type FlowParamValue,
} from "@/lib/flow/flow-doc";
import { removeNodeAndHeal } from "@/lib/flow/flow-ops";
import { canRedo, canUndo, draftStatus, isFlowDoc, type DraftStatus } from "@/lib/flow/flow-builder-state";
import { stepDescription } from "@/lib/flow/flow-builder-layout";
import type { FlowBuilderStore } from "@/lib/flow/flow-builder-store";
import { relativeTime } from "@/lib/relative-time";
import type { Familiar } from "@/lib/types";
import { WorkflowBuilderCanvas, type StepRunState } from "./workflow-builder-canvas";
import { WorkflowStepConnections } from "./workflow-step-connections";
import { WorkflowActivation } from "./workflow-activation";
import { WorkflowBuilderInspector } from "./workflow-builder-inspector";
import { WorkflowBuilderRunLog } from "./workflow-builder-run-log";
import { useWorkflowTestRun } from "./use-workflow-test-run";

const STATUS_TEXT: Record<DraftStatus, string> = {
  draft: "Draft",
  saved: "Saved",
  changed: "Unsaved changes",
};

const ZOOM_STEPS = [0.6, 0.75, 0.9, 1, 1.15, 1.3];
const RECENT_MS = 2400;

type Props = {
  store: FlowBuilderStore;
  familiars: readonly Familiar[];
  /** Starter prompts for an empty draft; each sends into the chat. */
  starters: ReactNode;
  onOpenRoutine: (id: string) => void;
  onKeepCopy: () => void;
  onNewDraft: () => void;
  onDiscardDraft: () => void;
};

export function WorkflowBuilderPane({ store, familiars, starters, onOpenRoutine, onKeepCopy, onNewDraft, onDiscardDraft }: Props) {
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const conflict = useSyncExternalStore(store.subscribe, store.hasConflict, store.hasConflict);
  const { doc } = state;
  const status = draftStatus(state);
  const { announce } = useAnnouncer();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [runOpen, setRunOpen] = useState(false);
  const [recentIds, setRecentIds] = useState<ReadonlySet<string>>(new Set());
  const testRun = useWorkflowTestRun(doc);
  const paneRef = useRef<HTMLElement | null>(null);

  // Highlight the steps the familiar's latest batch touched.
  const lastFamiliarEdit = [...state.edits].reverse().find((edit) => edit.actor === "familiar");
  const lastFamiliarRevision = lastFamiliarEdit?.revision ?? 0;
  useEffect(() => {
    if (!lastFamiliarEdit || lastFamiliarEdit.revision !== state.revision) return;
    setRecentIds(new Set(lastFamiliarEdit.nodeIds));
    const timer = setTimeout(() => setRecentIds(new Set()), RECENT_MS);
    return () => clearTimeout(timer);
    // Only a new familiar batch restarts the highlight.
  }, [lastFamiliarRevision]); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = selectedId ? doc.nodes.find((node) => node.id === selectedId) ?? null : null;
  useEffect(() => {
    if (selectedId && !selected) setSelectedId(null);
  }, [selected, selectedId]);

  const edit = (next: FlowDoc, label: string, nodeIds: string[]) => {
    const revision = store.getState().revision;
    store.dispatch({ type: "edit", next, label, nodeIds });
    if (revision !== store.getState().revision) announce(label);
  };

  const removeStep = (id: string) => {
    const node = doc.nodes.find((candidate) => candidate.id === id);
    if (!node) return;
    edit(tidyFlowLayout(removeNodeAndHeal(doc, id), "vertical"), `Removed ${node.name}`, [id]);
    if (selectedId === id) setSelectedId(null);
  };

  const addStepAfter = (afterId: string | null, type: string) => {
    const def = catalogNode(type);
    const created = createNode(doc, type, { x: 0, y: 0 });
    if (!def || !created) return;
    let next: FlowDoc = { ...doc, nodes: [...doc.nodes, created] };
    const after = afterId ? doc.nodes.find((node) => node.id === afterId) : undefined;
    const port = after ? catalogNode(after.type)?.outputs[0]?.id : undefined;
    if (after && port && def.inputs[0]) {
      const displaced = doc.edges.filter((edge) => edge.source === after.id && edge.sourceHandle === port);
      for (const edgeToMove of displaced) next = disconnect(next, edgeToMove.id);
      next = connect(next, after.id, port, created.id, def.inputs[0].id);
      if (def.outputs[0]) {
        for (const edgeToMove of displaced) next = connect(next, created.id, def.outputs[0].id, edgeToMove.target, edgeToMove.targetHandle);
      }
    }
    edit(tidyFlowLayout(next, "vertical"), after ? `Added ${created.name} after ${after.name}` : `Added ${created.name}`, [created.id]);
    setSelectedId(created.id);
  };

  const save = async () => {
    if (saving || !store.checkCurrent()) return;
    setSaving(true);
    setSaveError(null);
    try {
      const response = await fetch("/api/flows", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ flow: doc, expectedUpdatedAt: state.saved?.updatedAt ?? null }),
      });
      const json = (await response.json().catch(() => null)) as { ok?: boolean; flow?: FlowDoc; error?: string } | null;
      if (response.status === 409) {
        store.markConflict();
        return;
      }
      if (!response.ok || !json?.ok || !isFlowDoc(json.flow) || json.flow.id !== doc.id) throw new Error(json?.error ?? `HTTP ${response.status}`);
      store.dispatch({ type: "mark-saved", revision: state.revision, doc: json.flow, at: new Date().toISOString() });
      announce(store.getState().revision === state.revision ? `Saved ${json.flow.name}.` : "Saved the previous version. Your latest changes are still unsaved.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "save failed";
      setSaveError(`Couldn’t save the workflow: ${message}.`);
      announce("Couldn’t save the workflow.", "assertive");
    } finally {
      setSaving(false);
    }
  };

  const runBlock = flowRunBlockReason(doc);
  const testBlocked = !state.saved
    ? "Save the workflow once before testing it."
    : !runBlock.ok
      ? runBlock.reason ?? "This workflow can’t run yet."
      : null;
  const startTest = () => {
    setRunOpen(true);
    void testRun.start();
    announce("Testing the workflow.");
  };

  const runStates = useMemo(() => {
    const map = new Map<string, StepRunState>();
    if (testRun.state.phase === "running" || testRun.state.phase === "finished") {
      for (const step of testRun.state.steps) map.set(step.id, step.status);
    }
    return map;
  }, [testRun.state]);

  // ⌘Z / ⇧⌘Z inside the builder, unless a text field owns the keystroke.
  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) return;
      event.preventDefault();
      const current = store.getState();
      if (event.shiftKey) {
        if (!canRedo(current)) return;
        store.dispatch({ type: "redo" });
        announce("Redid the last change.");
      } else {
        if (!canUndo(current)) return;
        store.dispatch({ type: "undo" });
        announce("Undid the last change.");
      }
    };
    pane.addEventListener("keydown", onKey);
    return () => pane.removeEventListener("keydown", onKey);
  }, [announce, store]);

  return (
    <section ref={paneRef} className="wfb-pane" aria-label="Workflow builder">
      <header className="wfb-pane__head">
        <WorkflowName
          name={doc.name}
          onCommit={(name) => edit({ ...doc, name }, `Renamed the workflow to ${name}`, [])}
        />
        <span className="wfb-pane__status" data-status={status}>
          <span className="wfb-step__dot" aria-hidden="true" />
          {STATUS_TEXT[status]}
        </span>
        {state.savedAt && status === "saved" ? (
          <span className="wfb-pane__saved">Saved {relativeTime(state.savedAt)}</span>
        ) : null}
        <span className="wfb-pane__spacer" />
        <Button
          size="sm"
          variant="secondary"
          leadingIcon="ph:play"
          disabled={Boolean(testBlocked) || testRun.state.phase === "starting" || testRun.state.phase === "running"}
          title={testBlocked ?? "Run the current draft once, now"}
          onClick={startTest}
        >
          Test
        </Button>
        <Button
          size="sm"
          variant="primary"
          className="wfb-pane__save"
          loading={saving}
          disabled={conflict || saving || status === "saved"}
          onClick={() => void save()}
        >
          {status === "saved" ? "Saved" : "Save"}
        </Button>
        <OverflowMenu ariaLabel="More workflow actions" size="sm" placement="bottom-end" minWidth={220}>
          <PopoverItem icon="ph:clock" disabled={!state.saved} onSelect={() => setReviewing(true)}>
            Review activation
          </PopoverItem>
          <PopoverItem icon="ph:arrow-counter-clockwise" disabled={!canUndo(state)} onSelect={() => { store.dispatch({ type: "undo" }); announce("Undid the last change."); }}>
            Undo
          </PopoverItem>
          <PopoverItem icon="ph:arrow-clockwise" disabled={!canRedo(state)} onSelect={() => { store.dispatch({ type: "redo" }); announce("Redid the last change."); }}>
            Redo
          </PopoverItem>
          <PopoverItem icon="ph:tree-structure" disabled={doc.nodes.length === 0} onSelect={() => edit(tidyFlowLayout(doc, "vertical"), "Tidied the layout", [])}>
            Tidy layout
          </PopoverItem>
          <PopoverItem
            icon="ph:copy"
            onSelect={() => {
              void copyText(JSON.stringify(doc, null, 2)).then(() => announce("Copied the workflow as JSON."));
            }}
          >
            Copy as JSON
          </PopoverItem>
          <PopoverItem icon="ph:plus" onSelect={onNewDraft}>
            New workflow draft
          </PopoverItem>
          <PopoverItem icon="ph:trash" danger onSelect={onDiscardDraft}>
            Discard this draft
          </PopoverItem>
        </OverflowMenu>
      </header>
      {reviewing && state.saved && (
        <WorkflowActivation onKeepCopy={onKeepCopy} onOpenRoutine={onOpenRoutine} key={doc.id} id={doc.id} savedAt={state.saved.updatedAt} clean={status === "saved" && !conflict} onClose={() => setReviewing(false)} />
      )}

      {conflict ? (
        <div className="wfb-pane__banner">
          <ErrorState compact headline="This workflow changed elsewhere. Keep your edits as a new draft before leaving." actions={<Button size="xs" onClick={onKeepCopy}>Keep a copy</Button>} />
        </div>
      ) : saveError ? (
        <div className="wfb-pane__banner">
          <ErrorState compact headline={saveError} actions={<Button size="xs" onClick={() => void save()}>Try again</Button>} />
        </div>
      ) : null}

      <div className="wfb-pane__body" data-inspector={selected ? "open" : undefined}>
        <div className="wfb-pane__canvas-wrap">
          <WorkflowBuilderCanvas
            doc={doc}
            selectedId={selectedId}
            recentIds={recentIds}
            runStates={runStates}
            zoom={zoom}
            onSelect={setSelectedId}
            onRemove={removeStep}
            renderAddStep={(afterId, label) => (
              <AddStepButton label={`Add a step after ${label}`} onPick={(type) => addStepAfter(afterId, type)} compact />
            )}
            empty={
              <div className="wfb-coach">
                <p className="wfb-coach__title">Describe what this workflow should do</p>
                <p className="wfb-coach__body">Tell your familiar in the chat, or start from a suggestion. Steps appear here as it drafts them, and you can change any of them.</p>
                <div className="wfb-coach__starters">{starters}</div>
                <AddStepButton label="Add a trigger yourself" onPick={(type) => addStepAfter(null, type)} triggersOnly />
              </div>
            }
          />
          {doc.nodes.length ? (
            <div className="wfb-zoom" role="group" aria-label="Zoom">
              <IconButton icon="ph:minus" size="sm" variant="ghost" aria-label="Zoom out" disabled={zoom <= ZOOM_STEPS[0]} onClick={() => setZoom(stepZoom(zoom, -1))} />
              <span className="wfb-zoom__value" aria-live="polite">{Math.round(zoom * 100)}%</span>
              <IconButton icon="ph:plus" size="sm" variant="ghost" aria-label="Zoom in" disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]} onClick={() => setZoom(stepZoom(zoom, 1))} />
              <IconButton icon="ph:arrows-in" size="sm" variant="ghost" aria-label="Reset zoom" disabled={zoom === 1} onClick={() => setZoom(1)} />
            </div>
          ) : null}
        </div>
        {selected ? (
          <WorkflowBuilderInspector
            node={selected}
            connections={<WorkflowStepConnections doc={doc} node={selected} onEdit={(next, label, affected) => {
              edit(tidyFlowLayout(next, "vertical"), label, affected);
            }} />}
            familiars={familiars}
            onClose={() => setSelectedId(null)}
            onRename={(name) => edit(renameNode(doc, selected.id, name), `Renamed ${selected.name} to ${name}`, [selected.id])}
            onParam={(key: string, value: FlowParamValue, label: string) =>
              edit(setNodeParam(doc, selected.id, key, value), `Changed ${label.toLowerCase()} on ${selected.name}`, [selected.id])}
            onToggleDisabled={() =>
              edit(toggleNodeDisabled(doc, selected.id), `${selected.disabled ? "Enabled" : "Disabled"} ${selected.name}`, [selected.id])}
            onRemove={() => removeStep(selected.id)}
          />
        ) : null}
      </div>

      {runOpen ? (
        <WorkflowBuilderRunLog
          doc={doc}
          state={testRun.state}
          onClose={() => {
            setRunOpen(false);
            testRun.reset();
          }}
        />
      ) : null}
    </section>
  );
}

function stepZoom(current: number, direction: 1 | -1): number {
  const index = ZOOM_STEPS.findIndex((step) => step >= current - 0.001);
  const next = ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, (index < 0 ? 3 : index) + direction))];
  return next ?? current;
}

function WorkflowName({ name, onCommit }: { name: string; onCommit: (name: string) => void }) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const commit = () => {
    const trimmed = draft.trim().slice(0, 120);
    if (!trimmed) {
      setDraft(name);
      return;
    }
    if (trimmed !== name) onCommit(trimmed);
  };
  return (
    <input
      className="wfb-pane__name focus-ring"
      aria-label="Workflow name"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
          event.currentTarget.blur();
        }
        if (event.key === "Escape") {
          setDraft(name);
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function AddStepButton({
  label,
  onPick,
  compact = false,
  triggersOnly = false,
}: {
  label: string;
  onPick: (type: string) => void;
  compact?: boolean;
  triggersOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const groups = searchCatalog(query)
    .map((group) => ({
      ...group,
      nodes: group.nodes.filter((node) => !node.sticky && (triggersOnly ? node.isTrigger : !node.isTrigger)),
    }))
    .filter((group) => group.nodes.length > 0);
  return (
    <>
      {compact ? (
        <IconButton
          ref={anchorRef}
          icon="ph:plus"
          size="xs"
          variant="ghost"
          className="wfb-add-step wfb-add-step--compact"
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        />
      ) : (
        <Button
          ref={anchorRef}
          size="sm"
          variant="ghost"
          leadingIcon="ph:plus"
          className="wfb-add-step"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {label}
        </Button>
      )}
      <Popover open={open} onOpenChange={setOpen} anchorRef={anchorRef} placement="bottom-start" minWidth={260} ariaLabel={label} scrollStrategy="content">
        <div className="wfb-catalog">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            onClear={() => setQuery("")}
            placeholder="Search steps…"
            aria-label="Search steps"
          />
          <PopoverBody role="menu" ariaLabel={label}>
            {groups.length === 0 ? <p className="wfb-catalog__empty">No steps match “{query}”.</p> : null}
            {groups.map((group) => (
              <div key={group.group} role="group" aria-label={group.group}>
                <PopoverLabel>{group.group}</PopoverLabel>
                {group.nodes.map((node) => (
                  <PopoverItem
                    key={node.type}
                    icon={node.icon}
                    title={stepDescription(node.type)}
                    onSelect={() => {
                      setOpen(false);
                      setQuery("");
                      onPick(node.type);
                    }}
                  >
                    {node.label}
                  </PopoverItem>
                ))}
              </div>
            ))}
          </PopoverBody>
        </div>
      </Popover>
    </>
  );
}
