"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";
import { Input as CovenInput } from "@opencoven/ui/components/ui/input";
import { Textarea as CovenTextarea } from "@opencoven/ui/components/ui/textarea";
import { disclosureCount, Disclosure, DisclosureSection } from "@/components/ui/disclosure";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Familiar, SessionRow } from "@/lib/types";
import type {
  BoardAgenticEnhanceState,
  Card,
  CardLifecycle,
  CardPriority,
  CardStatus,
} from "@/lib/cave-board-types";
import { withAgenticEnhance } from "@/lib/board-list-card";
import { STATUSES, PRIORITIES } from "@/lib/cave-board-types";
import type { CaveProject } from "@/lib/cave-projects";
import { LifecycleBadge } from "@/components/ui/lifecycle-badge";
import { publishBoardChanged } from "@/lib/board-cache-events";
import { useFleetTokenEnabled } from "@/lib/omnigent/use-fleet-gate";
import { Icon } from "@/lib/icon";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { StandardSelect } from "@/components/ui/select";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { canonicalHarnessId } from "@/lib/harness-adapters";
import { inventoryProvenanceLabel, useRuntimeModelInventory } from "@/lib/use-runtime-model-options";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { HarnessFixActions } from "@/components/harness-fix-actions";
import { parseHarnessFailure } from "@/lib/harness-failure";
import { openFamiliarProjects } from "@/lib/familiar-projects-events";
import { useDateTimePrefs, formatDate, formatClock } from "@/lib/datetime-format";
import {
  cancelSystemBrowserUrlWindow,
  openSystemBrowserUrl,
  reserveSystemBrowserUrlWindow,
} from "@/lib/open-external";
import type { CardPatch } from "@/lib/board-card-ops";
import { sessionStatusTone, sessionStatusWord } from "@/lib/session-status";
import { BoardInspectorDebug } from "@/components/board-inspector-debug";
import { useProjectFamiliars } from "@/lib/use-project-familiars";
import { useProjects } from "@/lib/use-projects";
import { Button } from "@/components/ui/button";
import { BoardGateReview } from "./board-gate-review";
import { caveAgenticRecommendations } from "@/lib/feature-flags";
import { AsanaAttachSection, GitHubAttachSection } from "./board-inspector/board-inspector-integrations";
import { AttachmentsSection, LinksSection, StepsSection, TimeoutBadge } from "./board-inspector/board-inspector-sections";
import { BoardAgenticEnhanceSection } from "./board-inspector/board-inspector-enhance";

type LifecycleMove = { to: CardLifecycle; label: string; retry?: boolean };
const NEXT_MOVES: Record<CardLifecycle, LifecycleMove[]> = {
  queued:     [{ to: "dispatched", label: "dispatch" }, { to: "cancelled", label: "cancel" }],
  dispatched: [{ to: "running", label: "running" }, { to: "failed", label: "fail" }, { to: "cancelled", label: "cancel" }],
  running:    [{ to: "review", label: "review" }, { to: "completed", label: "complete" }, { to: "failed", label: "fail" }, { to: "cancelled", label: "cancel" }],
  review:     [{ to: "completed", label: "complete" }, { to: "failed", label: "fail" }],
  completed:  [],
  failed:     [{ to: "queued", label: "retry", retry: true }, { to: "cancelled", label: "cancel" }],
  cancelled:  [{ to: "queued", label: "re-queue" }],
};

function openProjectsSurface() {
  // Familiar → Projects. The helper latches before the mode flip, so the page
  // opens its Projects section even when the event loses the race (cave-c2zf).
  openFamiliarProjects();
}

type Props = {
  card: Card;
  familiars: Familiar[];
  sessions: SessionRow[];
  projects: CaveProject[];
  onClose: () => void;
  onPatch: (id: string, patch: CardPatch) => void | boolean | Promise<boolean>;
  onMoveStatus: (id: string, status: CardStatus) => void;
  onDelete: (id: string) => Promise<void>;
  onCardReplaced: (card: Card) => void;
  onOpenTaskWork?: (id: string) => Promise<void>;
  onOpenUrl?: (url: string) => void;
  chatLinking?: boolean;
  /** Surfaces an in-drawer error when /api/board/:id/chat fails (typically
   *  daemon offline → 502). Without this the failure only appears as a
   *  small banner at the top of the board, hidden behind the open drawer. */
  chatLinkError?: string | null;
  /** Harness-failure recovery: rebind the card's familiar to this adapter and
   *  re-run the task-chat start (provided only when chatLinkError is this card's). */
  onUseHarnessFix?: (harnessId: string) => void | Promise<void>;
  /** In-place folder confirmation for an unconfirmed-folder refusal (#6560),
   *  provided only when chatLinkError is this card's and names a project. The
   *  board-level banner sits behind this modal drawer, so it is offered here. */
  onConfirmFolder?: () => void | Promise<void>;
  confirmingFolder?: boolean;
};

async function postBoardLifecycleRequest(
  cardId: string,
  to: CardLifecycle,
  retry?: boolean,
): Promise<{ ok: true; card: Card } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/board/${cardId}/lifecycle`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ to, retry }),
    });
    const json = await res.json();
    if (!json.ok) {
      return { ok: false, error: json.error ?? "failed" };
    }
    return { ok: true, card: json.card as Card };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "failed" };
  }
}

async function launchBoardFleetRun(boardCardId: string, title: string, familiarId?: string): Promise<void> {
  const systemBrowserReservation = reserveSystemBrowserUrlWindow();
  let systemBrowserReservationConsumed = false;
  try {
    const { startOmnigentRunFromBrowser } = await import("@/lib/omnigent/browser-run");
    const result = await startOmnigentRunFromBrowser({
      prompt: title,
      familiarId,
      boardCardId,
      title,
      source: "cave-board",
    });
    if (!result.ok) {
      window.alert(result.error);
      return;
    }
    systemBrowserReservationConsumed = true;
    void openSystemBrowserUrl(result.webUrl, { reservation: systemBrowserReservation });
  } finally {
    if (!systemBrowserReservationConsumed) {
      cancelSystemBrowserUrlWindow(systemBrowserReservation);
    }
  }
}

export function BoardInspector({ card: listCard, familiars, sessions, projects, onClose, onPatch, onMoveStatus, onDelete, onCardReplaced: replaceListCard, onOpenTaskWork, onOpenUrl, chatLinking = false, chatLinkError, onUseHarnessFix, onConfirmFolder, confirmingFolder = false }: Props) {
  // The board list leaves out Enhance proposal history (#5690), so the
  // inspector loads its card in full and refreshes it whenever the card
  // changes. Mutation responses carry the full card and update it directly,
  // so a lean list poll never blanks the proposals already on screen.
  const [loadedEnhance, setLoadedEnhance] = useState<BoardAgenticEnhanceState | null>(
    listCard.agenticEnhance ?? null,
  );
  const cardId = listCard.id;
  const cardUpdatedAt = listCard.updatedAt;
  // Every write to loadedEnhance takes a new sequence number; a load applies
  // only if nothing newer (a later load or a mutation response) landed while
  // it was in flight, and never after its effect was cleaned up.
  const enhanceSeqRef = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    const seq = ++enhanceSeqRef.current;
    void fetch(`/api/board/${encodeURIComponent(cardId)}`, { cache: "no-store", signal: controller.signal })
      .then((res) => res.json())
      .then((json: { ok?: boolean; card?: Card }) => {
        if (controller.signal.aborted || seq !== enhanceSeqRef.current) return;
        if (json?.ok && json.card?.id === cardId) setLoadedEnhance(json.card.agenticEnhance ?? null);
      })
      .catch(() => {
        /* the list card still renders; proposals stay as last known */
      });
    return () => controller.abort();
  }, [cardId, cardUpdatedAt]);
  const card = withAgenticEnhance(listCard, loadedEnhance);
  const onCardReplaced = (next: Card) => {
    if (next.id === cardId) {
      enhanceSeqRef.current += 1;
      setLoadedEnhance(next.agenticEnhance ?? null);
    }
    replaceListCard(next);
  };
  const dtPrefs = useDateTimePrefs();
  const [closing, setClosing] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [lifecycleBusy, setLifecycleBusy] = useState<CardLifecycle | null>(null);
  const [lifecycleErr, setLifecycleErr] = useState<string | null>(null);
  // The Lifecycle section (state machine moves + created/updated stamps) is
  // power-user/debug info that confuses most people, so it's collapsed by
  // default — the badge summary still shows in the header chip; expand only
  // when you actually need to dispatch/cancel or read the timestamps.
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  const [newLabel, setNewLabel] = useState("");
  // Fleet buttons stay hidden unless OMNIGENT_TOKEN is set up in the user's Vault (cave-cfvv).
  const fleetEnabled = useFleetTokenEnabled();

  const session = sessions.find((s) => s.id === card.sessionId) ?? null;
  const moves = NEXT_MOVES[card.lifecycle] ?? [];
  const approvalBound = card.nextStep?.requiresApproval === true
    || (
      caveAgenticRecommendations()
      && (card.agenticEnhance?.proposals.some(
        (proposal) => proposal.state !== "dismissed" && proposal.state !== "reverted" && proposal.needsHuman,
      ) ?? false)
    );
  const availableMoves = approvalBound
    ? moves.filter((move) => move.to !== "dispatched")
    : moves;
  const currentFamiliar = familiars.find((f) => f.id === card.familiarId) ?? null;
  const modelHarness = canonicalHarnessId(
    currentFamiliar?.harness ?? currentFamiliar?.defaultHarness ?? "",
  );
  const runtimeModelInventory = useRuntimeModelInventory(modelHarness, currentFamiliar?.id ?? null);
  const runtimeModelOptions = runtimeModelInventory.models;
  const allowCustomModel = runtimeModelInventory.allowCustom;
  const [modelCustomMode, setModelCustomMode] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState(card.modelOverride ?? "");
  const taskModelIsCustom = Boolean(
    card.modelOverride && !runtimeModelOptions.some((option) => option.id === card.modelOverride),
  );
  // OpenCode and Grok discover model catalogs asynchronously. Keep a custom
  // input mounted while it contains an unsaved edit, otherwise a late catalog
  // response can replace the input with a select and discard what was typed.
  const hasUnsavedCustomModelDraft = customModelDraft !== (card.modelOverride ?? "");
  // Starting a task creates its session from the persisted card. Keep a model
  // save queue in flight until it settles so selecting a model and immediately
  // pressing Start work cannot create the session with the prior default. The
  // queue also preserves intent when an input blur and a familiar change fire
  // back-to-back: the familiar's clearing patch must win over the old custom id.
  const pendingModelSaveRef = useRef<Promise<boolean> | null>(null);
  const taskModelPatch = (modelOverride: string | null): CardPatch => ({
    modelOverride,
    modelOverrideHarness: modelOverride ? modelHarness || null : null,
  });
  const persistTaskModelPatch = (patch: CardPatch) => {
    const previous = pendingModelSaveRef.current ?? Promise.resolve(true);
    const pending = previous
      .catch(() => false)
      .then(() => Promise.resolve(onPatch(card.id, patch)))
      .then((saved) => saved !== false)
      .catch(() => false);
    pendingModelSaveRef.current = pending;
    void pending.finally(() => {
      if (pendingModelSaveRef.current === pending) pendingModelSaveRef.current = null;
    });
  };
  const openTaskWorkAfterModelSave = async () => {
    const saved = await (pendingModelSaveRef.current ?? Promise.resolve(true));
    if (saved) await onOpenTaskWork?.(card.id);
  };
  useEffect(() => {
    setCustomModelDraft(card.modelOverride ?? "");
  }, [card.modelOverride]);
  const taskModelOptions = [
    { value: "", label: "Familiar default" },
    ...(taskModelIsCustom && card.modelOverride && !allowCustomModel
      ? [{
          value: card.modelOverride,
          label: `${card.modelOverride} (not offered)`,
          disabled: true,
        }]
      : []),
    ...runtimeModelOptions.map((option) => ({ value: option.id, label: option.label })),
    ...(allowCustomModel && runtimeModelOptions.length > 0
      ? [{ value: "__custom__", label: "Custom…" }]
      : []),
  ];
  const resolvedFamiliarList = useResolvedFamiliars(currentFamiliar ? [currentFamiliar] : [], { includeArchived: true });
  const resolvedFamiliar = resolvedFamiliarList[0] ?? null;
  const {
    familiars: eligibleFamiliars,
    loading: eligibleFamiliarsLoading,
    loadedSuccessfully: eligibleFamiliarsLoaded,
  } = useProjectFamiliars({ projectId: card.projectId ?? null });
  // Cards can already have a familiar before their project is chosen (for
  // example after an inline familiar assignment). In that direction, only
  // expose projects the familiar can actually use for session launch.
  const {
    projects: accessibleProjects,
    loading: accessibleProjectsLoading,
    loadedSuccessfully: accessibleProjectsLoaded,
  } = useProjects({ familiarId: card.familiarId, enabled: Boolean(card.familiarId) });
  const projectPickerReady = !card.familiarId || (accessibleProjectsLoaded && !accessibleProjectsLoading);
  const projectOptions = !card.familiarId
    ? [
        { value: "", label: "No project" },
        ...projects.map((project) => ({ value: project.id, label: project.name })),
      ]
    : accessibleProjectsLoading
      ? [{ value: "", label: "Loading accessible projects…", disabled: true }]
      : !accessibleProjectsLoaded
        ? [{ value: "", label: "Could not load accessible projects", disabled: true }]
        : [
            { value: "", label: "No project" },
            ...accessibleProjects.map((project) => ({ value: project.id, label: project.name })),
          ];

  // Preserve an assignment that remains authorized, but fail closed if a
  // project edit makes the card's familiar ineligible for its task launch.
  useEffect(() => {
    if (!card.projectId || !card.familiarId || !eligibleFamiliarsLoaded) return;
    if (!eligibleFamiliars.some((familiar) => familiar.id === card.familiarId)) {
      // A linked session belongs to the prior familiar/project context. Keep
      // it from being reopened after the task is reassigned to an authorized
      // familiar, which can use a different runtime or harness.
      onPatch(card.id, { familiarId: null, sessionId: null });
    }
  }, [card.familiarId, card.id, card.projectId, eligibleFamiliars, eligibleFamiliarsLoaded, onPatch]);

  const familiarPickerReady = !card.projectId || (eligibleFamiliarsLoaded && !eligibleFamiliarsLoading);
  const familiarOptions = !card.projectId
    ? [
        { value: "", label: "Unassigned" },
        ...familiars.map((familiar) => ({ value: familiar.id, label: familiar.display_name })),
      ]
    : eligibleFamiliarsLoading
      ? [{ value: "", label: "Loading authorized familiars…", disabled: true }]
      : !eligibleFamiliarsLoaded
        ? [{ value: "", label: "Could not load authorized familiars", disabled: true }]
        : [
            { value: "", label: "Unassigned" },
            ...eligibleFamiliars.map((familiar) => ({ value: familiar.id, label: familiar.display_name })),
          ];

  const close = () => { setClosing(true); setTimeout(onClose, 180); };

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(!closing, dialogRef, { onEscape: close });

  const addLabel = () => {
    const l = newLabel.trim();
    if (!l || card.labels.includes(l)) return;
    onPatch(card.id, { ops: { labelOps: [{ op: "add", value: l }] } });
    setNewLabel("");
  };

  const doLifecycle = async (to: CardLifecycle, retry?: boolean) => {
    setLifecycleBusy(to); setLifecycleErr(null);
    const result = await postBoardLifecycleRequest(card.id, to, retry);
    if (!result.ok) {
      setLifecycleErr(result.error);
    } else {
      publishBoardChanged();
      onCardReplaced(result.card);
    }
    setLifecycleBusy(null);
  };

  if (typeof document === "undefined") return null;

  // Portal to <body> so the drawer's `position: fixed` resolves against the
  // viewport, NOT the `.cave-mode-fade` mode wrapper. That wrapper retains a
  // transform from its `cave-mode-in … both` animation, which silently makes
  // it the containing block for fixed descendants — so an inline drawer
  // anchored its `right:0`/`width:480px` to the (narrower, inset) detail panel
  // instead of the window. Symptoms: a right-edge gap on desktop and left-
  // clipped content on narrow viewports. Mirrors the ui/Modal portal pattern.
  const referenceUrls = new Set([
    ...(card.links ?? []),
    ...(card.github ?? []).map(item => item.url),
    ...(card.asana ?? []).map(item => item.url),
  ]);
  const fileCount = card.attachments?.length ?? 0;
  const referenceSummary = [
    referenceUrls.size > 0 && disclosureCount(referenceUrls.size, "link"),
    fileCount > 0 && disclosureCount(fileCount, "file"),
  ].filter(Boolean).join(" · ");

  return createPortal(
    <>
      <div className="board-drawer-backdrop" onClick={close} />
      <div ref={dialogRef} className={`board-drawer${closing ? " board-drawer--closing" : ""}`} role="dialog" aria-modal aria-label="Card inspector" tabIndex={-1}>
        <div className="board-drawer-header">
          <label className="board-drawer-title-block">
            <span className="board-drawer-field-label">Task details</span>
            <CovenInput
              density="compact" className="board-drawer-title-input"
              defaultValue={card.title}
              aria-label="Card title"
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
              }}
              onBlur={(e) => {
                const next = e.target.value.trim();
                if (next && next !== card.title) onPatch(card.id, { title: next });
                else e.target.value = card.title;
              }}
            />
          </label>
          <CovenButton variant="ghost" density="compact" size="icon" type="button" className="board-drawer-close" onClick={close} aria-label="Close">
            <Icon name="ph:x-bold" width={12} />
          </CovenButton>
        </div>

        <div className="board-drawer-body">
          <div className="board-drawer-field">
            <div className="board-drawer-field-label">Conversation</div>
            {session && !chatLinkError ? (
              <div className="board-drawer-chat-linked-row">
                <CovenButton variant="ghost" density="compact"
                  type="button"
                  className="board-drawer-chat-card board-drawer-chat-card--linked"
                  onClick={() => void onOpenTaskWork?.(card.id)}
                >
                  <span className="board-drawer-chat-icon" aria-hidden>
                    <Icon name="ph:chat-circle-dots" width={14} />
                  </span>
                  <span className="board-drawer-chat-body">
                    <span className="board-drawer-chat-title">{session.title && session.title !== card.title ? session.title : "Open conversation"}</span>
                    {/* cave-32ks: live session state — dot + word — so the
                        drawer answers "is the familiar on it?" at a glance. */}
                    <span className="board-drawer-chat-desc">
                      <span
                        className={`board-drawer-chat-status-dot board-drawer-chat-status-dot--${sessionStatusTone(session.status)}`}
                        aria-hidden
                      />
                      {sessionStatusWord(session.status)}
                    </span>
                  </span>
                  <Icon name="ph:arrow-right-bold" width={12} className="board-drawer-chat-trail" />
                </CovenButton>
                <CovenButton variant="ghost" density="compact"
                  type="button"
                  className="board-drawer-chat-unlink"
                  title="Unlink work session"
                  aria-label="Unlink work session"
                  onClick={() => onPatch(card.id, { sessionId: null })}
                >
                  <Icon name="ph:x" width={13} />
                </CovenButton>
              </div>
            ) : (
              <div className="board-drawer-chat-card board-drawer-chat-card--empty">
                <span className="board-drawer-chat-icon board-drawer-chat-icon--empty" aria-hidden>
                  <Icon name="ph:chat-circle-dots" width={14} />
                </span>
                <span className="board-drawer-chat-body">
                  <span className="board-drawer-chat-title">
                    {chatLinkError ? "Couldn't start work" : "No work session"}
                  </span>
                  <span className="board-drawer-chat-desc">
                    {chatLinkError
                      ? chatLinkError
                      : "Start focused work with this task's familiar."}
                  </span>
                  {(() => {
                    const failure =
                      chatLinkError && onUseHarnessFix ? parseHarnessFailure(chatLinkError) : null;
                    return failure ? (
                      <HarnessFixActions
                        failure={failure}
                        busy={chatLinking}
                        onUseHarness={onUseHarnessFix}
                        className="mt-1"
                      />
                    ) : null;
                  })()}
                  {chatLinkError && onConfirmFolder ? (
                    <Button
                      variant="secondary"
                      size="xs"
                      leadingIcon="ph:seal-check"
                      loading={confirmingFolder}
                      disabled={chatLinking}
                      className="mt-1 self-start"
                      onClick={() => void onConfirmFolder()}
                    >
                      Confirm folder
                    </Button>
                  ) : null}
                </span>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    className="board-drawer-chat-cta"
                    disabled={chatLinking}
                    title="Start work"
                    onClick={() => void openTaskWorkAfterModelSave()}
                  >
                    {chatLinking ? "Starting…" : chatLinkError ? "Retry" : "Start work"}
                    <Icon name="ph:arrow-right-bold" width={11} />
                  </button>
                  {fleetEnabled ? (
                    <button
                      type="button"
                      className="board-drawer-chat-cta"
                      title="Run on Omnigent fleet"
                      onClick={() => {
                        void launchBoardFleetRun(card.id, card.title, card.familiarId ?? undefined);
                      }}
                    >
                      Fleet
                      <Icon name="ph:desktop" width={11} />
                    </button>
                  ) : null}
                </div>
              </div>
            )}
          </div>

          <BoardGateReview key={card.id + card.updatedAt} card={card} onSaved={onCardReplaced}/>
          <div className="board-drawer-meta-card">
            <h3 className="board-drawer-section-title">Properties</h3>
            <div className="board-drawer-grid-2">
              <div className="board-drawer-field">
                <div className="board-drawer-field-label">Status</div>
                <div className="board-drawer-select-shell board-drawer-select-shell--with-leading">
                  <span className={`board-drawer-status-dot board-drawer-status-dot--${card.status}`} aria-hidden />
                  <StandardSelect<CardStatus>
                    label="Status"
                    className="board-drawer-field-select board-drawer-field-select--styled"
                    value={card.status}
                    onChange={(next) => onMoveStatus(card.id, next)}
                    options={STATUSES.map((s) => ({ value: s, label: s.charAt(0).toUpperCase() + s.slice(1) }))}
                    showCaret={false}
                  />
                  <Icon name="ph:caret-up-down-bold" width={11} className="board-drawer-select-caret" />
                </div>
              </div>
              <div className="board-drawer-field">
                <div className="board-drawer-field-label">Priority</div>
                <div className="board-drawer-select-shell board-drawer-select-shell--with-leading">
                  <span className={`board-drawer-priority-flag board-drawer-priority-flag--${card.priority}`} aria-hidden />
                  <StandardSelect<CardPriority>
                    label="Priority"
                    className="board-drawer-field-select board-drawer-field-select--styled"
                    value={card.priority}
                    onChange={(next) => onPatch(card.id, { priority: next })}
                    options={PRIORITIES.map((p) => ({ value: p, label: p.charAt(0).toUpperCase() + p.slice(1) }))}
                    showCaret={false}
                  />
                  <Icon name="ph:caret-up-down-bold" width={11} className="board-drawer-select-caret" />
                </div>
              </div>
            </div>

            <div className="board-drawer-grid-2 board-drawer-assignment">
              <div className="board-drawer-field">
                <div className="board-drawer-field-label board-drawer-field-label--split">
                  <span>Project</span>
                  <button
                    type="button"
                    className="board-drawer-inline-link"
                    onClick={openProjectsSurface}
                    title="Open Projects"
                  >
                    <Icon name="ph:folder-open" width={11} />
                    Open Projects
                  </button>
                </div>
                <div className="board-drawer-select-shell board-drawer-select-shell--with-leading">
                  <span className="board-drawer-project-icon" aria-hidden>
                    <Icon name="ph:folder" width={12} className="text-[var(--text-muted)]" />
                  </span>
                  <StandardSelect
                    label="Project"
                    className="board-drawer-field-select board-drawer-field-select--styled"
                    value={projectPickerReady ? card.projectId ?? "" : ""}
                    onChange={(next) => {
                      const selectedProject = (card.familiarId ? accessibleProjects : projects)
                        .find((project) => project.id === next) ?? null;
                      // A familiar-first project list is server-scoped to that
                      // familiar's session-launch access, so keep the valid
                      // assignment. Its linked session may use another project.
                      onPatch(card.id, {
                        projectId: selectedProject?.id ?? null,
                        cwd: selectedProject?.root ?? null,
                        sessionId: null,
                      });
                    }}
                    options={projectOptions}
                    disabled={!projectPickerReady}
                    showCaret={false}
                  />
                  <Icon name="ph:caret-up-down-bold" width={11} className="board-drawer-select-caret" />
                </div>
                {projects.length === 0 ? (
                  <p className="board-drawer-field-hint">
                    No projects yet. Open Projects to add one, then choose it here.
                  </p>
                ) : null}
                {projects.length > 0 && !card.projectId && !card.cwd ? (
                  <p className="board-drawer-field-hint board-drawer-field-hint--nudge">
                    Choose a project to start work or open its linked session.
                  </p>
                ) : null}
              </div>

              <div className="board-drawer-field">
                <div className="board-drawer-field-label">Familiar</div>
                <div className="board-drawer-select-shell board-drawer-select-shell--with-leading">
                  <span className="board-drawer-familiar-avatar" aria-hidden>
                    {resolvedFamiliar ? (
                      <FamiliarAvatar familiar={resolvedFamiliar} size="sm" />
                    ) : (
                      <Icon name="ph:user" width={12} className="text-[var(--text-muted)]" />
                    )}
                  </span>
                  <StandardSelect
                    label="Familiar"
                    className="board-drawer-field-select board-drawer-field-select--styled"
                    value={familiarPickerReady ? card.familiarId ?? "" : ""}
                    onChange={(next) => {
                      setModelCustomMode(false);
                      // Rebinding changes the runtime context; its linked session and
                      // task-specific model cannot safely follow the new familiar.
                      persistTaskModelPatch({
                        familiarId: next || null,
                        sessionId: null,
                        ...taskModelPatch(null),
                      });
                    }}
                    options={familiarOptions}
                    disabled={!familiarPickerReady}
                    showCaret={false}
                  />
                  <Icon name="ph:caret-up-down-bold" width={11} className="board-drawer-select-caret" />
                </div>
              </div>
            </div>
          </div>

          <BoardAgenticEnhanceSection card={card} onCardReplaced={onCardReplaced} />

          <StepsSection card={card} onPatch={onPatch} />

          <div className="board-drawer-field">
            <div className="board-drawer-field-label"><Icon name="ph:note-bold" width={11} /> Notes</div>
            <CovenTextarea
              density="compact"
              aria-label="Notes"
              className="board-drawer-field-textarea"
              defaultValue={card.notes}
              placeholder="Add task notes…"
              onBlur={(e) => { if (e.target.value !== card.notes) onPatch(card.id, { notes: e.target.value }); }}
            />
          </div>

          <div className="board-drawer-field">
            <div className="board-drawer-field-label">
              <Icon name="ph:tag-bold" width={11} /> Labels
              {card.labels.length > 0 && <span className="board-drawer-count-pill">{card.labels.length}</span>}
            </div>
            {card.labels.length > 0 && (
              <div className="board-label-chips [margin-bottom:var(--space-2)]!">
                {card.labels.map((l) => (
                  <span key={l} className="board-label-chip">
                    {l}
                    <button type="button" className="board-label-chip-remove"
                      onClick={() => onPatch(card.id, { ops: { labelOps: [{ op: "remove", value: l }] } })}
                      aria-label={`Remove ${l}`}>
                      <Icon name="ph:x-bold" width={8} />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="[display:flex]! [gap:6px]!">
              <CovenInput density="compact" aria-label="Add label" className="board-drawer-field-input flex-1" placeholder="Add label…"
                value={newLabel} onChange={(e) => setNewLabel(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLabel(); } }} />
              <CovenButton variant="outline" density="compact" type="button" onClick={addLabel} disabled={!newLabel.trim()}>
                <Icon name="ph:plus-bold" width={11} /> Add
              </CovenButton>
            </div>
          </div>

          <section className="board-drawer-meta-card" aria-label="Schedule">
            <h3 className="board-drawer-section-title">Schedule</h3>
            <div className="board-drawer-grid-2">
              <div className="board-drawer-field">
                <div className="board-drawer-field-label">Start date</div>
                <CovenInput
                  density="compact"
                  aria-label="Start date"
                  className="board-drawer-field-input"
                  type="date"
                  value={card.startDate ?? ""}
                  onChange={(e) => onPatch(card.id, { startDate: e.target.value || null })}
                />
              </div>
              <div className="board-drawer-field">
                <div className="board-drawer-field-label">End date</div>
                <CovenInput
                  density="compact"
                  aria-label="End date"
                  className="board-drawer-field-input"
                  type="date"
                  value={card.endDate ?? ""}
                  onChange={(e) => onPatch(card.id, { endDate: e.target.value || null })}
                />
              </div>
            </div>
          </section>

          <Disclosure summary="Links and files" preview={referenceSummary || "None"} defaultOpen={Boolean(referenceSummary)}>
            <DisclosureSection>
              <div className="board-drawer-reference-list">
                <LinksSection card={card} onPatch={onPatch} onOpenUrl={onOpenUrl} />

                <GitHubAttachSection card={card} familiars={familiars} onPatch={onPatch} onOpenUrl={onOpenUrl} />

                <AsanaAttachSection card={card} onPatch={onPatch} onOpenUrl={onOpenUrl} />

                <AttachmentsSection card={card} onPatch={onPatch} />
              </div>
            </DisclosureSection>
          </Disclosure>

          <Disclosure summary="Runtime model" preview={card.modelOverride || "Familiar default"}>
            <DisclosureSection>
              <div className="board-drawer-field">
                <div className="board-drawer-field-label">Model · {inventoryProvenanceLabel(runtimeModelInventory.provenance, runtimeModelInventory.loading)}</div>
                {runtimeModelInventory.loading ? (
                  <p className="board-drawer-field-hint" role="status">Loading model inventory…</p>
                ) : (runtimeModelOptions.length > 0 || (taskModelIsCustom && !allowCustomModel)) &&
                  !modelCustomMode &&
                  (!taskModelIsCustom || !allowCustomModel) &&
                  (!hasUnsavedCustomModelDraft || !allowCustomModel) ? (
                  <div className="board-drawer-select-shell board-drawer-select-shell--with-leading">
                    <span className="board-drawer-project-icon" aria-hidden>
                      <Icon name="ph:brain" width={12} className="text-[var(--text-muted)]" />
                    </span>
                    <StandardSelect
                      label="Model"
                      className="board-drawer-field-select board-drawer-field-select--styled"
                      value={card.modelOverride ?? ""}
                      onChange={(next) => {
                        if (next === "__custom__") {
                          setModelCustomMode(true);
                          setCustomModelDraft("");
                          return;
                        }
                        persistTaskModelPatch(taskModelPatch(next || null));
                      }}
                      options={taskModelOptions}
                      disabled={!currentFamiliar || Boolean(card.sessionId)}
                      title={card.sessionId ? "Unlink work before changing the task model" : undefined}
                      showCaret={false}
                    />
                    <Icon name="ph:caret-up-down-bold" width={11} className="board-drawer-select-caret" />
                  </div>
                ) : allowCustomModel ? (
                  <CovenInput
                    density="compact"
                    aria-label="Custom model"
                    className="board-drawer-field-input"
                    value={customModelDraft}
                    onChange={(event) => setCustomModelDraft(event.target.value)}
                    onBlur={() => {
                      setModelCustomMode(false);
                      persistTaskModelPatch(taskModelPatch(customModelDraft || null));
                    }}
                    placeholder={currentFamiliar ? "provider/model (optional)" : "Assign a familiar first"}
                    disabled={!currentFamiliar || Boolean(card.sessionId)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                ) : (
                  <p className="board-drawer-field-hint" role="status">
                    No selectable models are available.
                  </p>
                )}
                <p className="board-drawer-field-hint">
                  {card.sessionId
                    ? "This task's linked work session keeps its current model."
                    : "Leave blank to use the familiar's configured default."}
                </p>
              </div>
            </DisclosureSection>
          </Disclosure>

          <div className="board-drawer-field">
            <div className="board-drawer-field-label [display:flex]! [align-items:center]! [justify-content:space-between]!">
              <span className="[display:inline-flex]! [align-items:center]! [gap:5px]!">
                Lifecycle
              </span>
              <CovenButton data-disclosure-trigger=""
                variant="outline"
                density="compact"
                type="button"
                onClick={() => setLifecycleOpen((v) => !v)}
                aria-expanded={lifecycleOpen}
                title={lifecycleOpen ? "Hide lifecycle details" : "Show lifecycle details"}
              >

                {lifecycleOpen ? "Hide" : "Show"}
              </CovenButton>
            </div>
            {lifecycleOpen && (
              <>
                <div className="board-drawer-lifecycle-card">
                  <div className="board-drawer-lifecycle-row">
                    <LifecycleBadge lifecycle={card.lifecycle} needsHuman={card.needsHuman} />
                    {card.lifecycle === "running" && <TimeoutBadge runningSince={card.runningSince} timeoutMs={card.timeoutMs} />}
                    {card.retryCount > 0 && (
                      <span className="board-drawer-count-pill" title={`Retried ${card.retryCount} of ${card.maxRetries} times`}>
                        retry {card.retryCount}/{card.maxRetries}
                      </span>
                    )}
                  </div>
                  {card.lifecycleReason ? (
                    <p style={{ margin: 0, fontSize: 10.5, overflowWrap: "anywhere", color: card.lifecycle === "failed" ? "var(--color-danger)" : "var(--text-muted)" }}>
                      <span className="[margin-right:6px]! [font-size:var(--text-2xs)]! [text-transform:uppercase]! [letter-spacing:0.08em]! [color:var(--text-muted)]!">Reason</span>
                      {card.lifecycleReason}
                    </p>
                  ) : null}
                  {availableMoves.length > 0 && (
                    <div className="board-drawer-lifecycle-actions">
                      {availableMoves.map((m) => (
                        <button
                          key={`${m.to}-${m.retry}`}
                          type="button"
                          className={`board-drawer-lifecycle-action${m.retry ? " board-drawer-lifecycle-action--retry" : ""}${m.to === "cancelled" ? " board-drawer-lifecycle-action--danger" : ""}`}
                          disabled={lifecycleBusy !== null}
                          onClick={() => void doLifecycle(m.to, m.retry)}
                        >
                          {lifecycleBusy === m.to ? "…" : m.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {approvalBound ? (
                    <p className="board-drawer-field-hint board-drawer-field-hint--nudge">
                      Approval is required before dispatching this task.
                    </p>
                  ) : null}
                  {lifecycleErr && <p className="board-drawer-lifecycle-error">{lifecycleErr}</p>}
                </div>

                <div className="board-drawer-stamps">
                  <span><span className="board-drawer-stamp-label">Created</span> {`${formatDate(card.createdAt, dtPrefs, { year: true })} ${formatClock(card.createdAt, dtPrefs)}`}</span>
                  <span className="board-drawer-stamp-sep">·</span>
                  <span><span className="board-drawer-stamp-label">Updated</span> {`${formatDate(card.updatedAt, dtPrefs, { year: true })} ${formatClock(card.updatedAt, dtPrefs)}`}</span>
                  {card.lifecycleAt ? (
                    <>
                      <span className="board-drawer-stamp-sep">·</span>
                      <span><span className="board-drawer-stamp-label">State since</span> {`${formatDate(card.lifecycleAt, dtPrefs, { year: true })} ${formatClock(card.lifecycleAt, dtPrefs)}`}</span>
                    </>
                  ) : null}
                </div>
              </>
            )}
          </div>

          <BoardInspectorDebug card={card} />
        </div>

        <div className="board-drawer-footer">
          {deleteConfirm ? (
            <div className="board-drawer-confirm">
              <span className="board-drawer-confirm-text">Delete this card?</span>
              <CovenButton variant="outline" density="compact" type="button" onClick={() => setDeleteConfirm(false)}>Cancel</CovenButton>
              <CovenButton variant="destructive" density="compact" type="button"
                onClick={async () => { await onDelete(card.id); close(); }}>
                <Icon name="ph:trash" width={11} /> Delete
              </CovenButton>
            </div>
          ) : (
            <CovenButton variant="destructive-ghost" density="compact" type="button" onClick={() => setDeleteConfirm(true)}>
              <Icon name="ph:trash" width={11} /> Delete
            </CovenButton>
          )}
          <CovenButton variant="outline" density="compact" type="button" onClick={close}>Close</CovenButton>
        </div>
      </div>
    </>,
    document.body,
  );
}
