"use client";

// Shared quick-chat state + send logic, used by both the Tauri standalone
// window (`TrayQuickChat`) and the in-app dropdown (`QuickChatOverlay`). It
// loads the familiar roster, resolves @mentions, and holds a *multi-turn*
// conversation with the chosen familiar — streaming each reply through the
// sanctioned chat bridge and resuming the same session so follow-ups keep
// their context. Switching familiars (in the picker or via a leading @mention)
// starts a fresh thread; `newThread()` clears the current one on demand.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { defaultFamiliarProject, type CaveProject } from "@/lib/cave-projects-types";
import {
  stripPreviewOnlyAttachmentFieldsKeepingImages,
  type ChatAttachment,
} from "@/lib/chat-attachments";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import type { ChatTurnLifecycle } from "@/lib/chat-turn-state";
import {
  carryModelControlValues,
  type ModelControlCapability,
  type ModelControlFamily,
  type ModelControlValues,
} from "@/lib/model-control-capabilities";
import { resolveQuickChatTarget, type QuickChatTarget } from "@/lib/quick-chat";
import { streamFamiliarText } from "@/lib/familiar-stream";
import type { Familiar } from "@/lib/types";
import { bindChatAccess, chooseChatAccess, readChatAccess, subscribeChatAccess, readChatComposerPrefs } from "@/lib/chat-composer-prefs";
import type { CommandPermissionMode } from "@/lib/command-controls";
import { useFamiliarProjectPreferences } from "@/lib/use-familiar-project-preferences";
import { parseChatSpeed, sendSpeedControls, type ChatSpeed } from "@/lib/chat-speed";
import { useChatSpeed } from "@/lib/use-chat-speed";
import { useFirstUse } from "@/components/first-use-provider";
import { useProjects } from "@/lib/use-projects";

const LAST_FAMILIAR_KEY = "cave.quick-chat.last-familiar";

function writeLastFamiliar(id: string): void {
  try {
    window.localStorage.setItem(LAST_FAMILIAR_KEY, id);
  } catch {
    // Best-effort only.
  }
}

export type QuickChatSendState = "idle" | "sending" | "done";

export type QuickChatRole = "user" | "assistant";

export type QuickChatMessage = {
  id: string;
  role: QuickChatRole;
  text: string;
  /** Files that rode with a user turn (shown as a chip line in the bubble). */
  attachments?: ChatAttachment[];
  /** Assistant turn still streaming in. */
  pending?: boolean;
  lifecycle?: ChatTurnLifecycle;
  startedAt?: string;
  durationMs?: number;
  /** Per-turn error (the familiar failed / reported an error). */
  error?: string | null;
  /** Local note (slash-command output like /help) — rendered as an assistant
   *  turn but never sent to the daemon, never a regenerate anchor, and never
   *  a reply-recommendation trigger or lifecycle announcement owner. */
  local?: boolean;
  /** Honest model/control outcome returned with the completed assistant turn. */
  responseMetadata?: ChatResponseMetadata;
};

/** A message parked while a reply streams — auto-sent (in order) when the
 *  in-flight turn settles naturally. Stop parks the queue. */
export type QueuedQuickChatMessage = {
  permissionMode?: CommandPermissionMode;
  id: string;
  text: string;
  attachments?: ChatAttachment[];
  /** Queue-time intent; later composer changes must not rewrite this turn. */
  modelOverride?: string | null;
  modelControls?: ModelControlValues;
};

type QuickChatSendIntent = {
  permissionMode?: CommandPermissionMode;
  modelOverride: string | null;
  modelControls: ModelControlValues;
};

type ActiveQuickChatSend = {
  assistantId: string;
  controller: AbortController;
  runId: string;
  sessionId: string | null;
  normalStopOutcomePromise?: Promise<QuickChatStopOutcome>;
  cleanupStopOutcomePromise?: Promise<QuickChatStopOutcome>;
  cleanupStopSent: boolean;
  suppressSettlementUi?: boolean;
};

type QuickChatStopResponse = {
  stopped: boolean;
  queued: boolean;
};

async function requestQuickChatStop(
  active: ActiveQuickChatSend,
  options: { keepalive?: boolean } = {},
): Promise<QuickChatStopResponse> {
  const response = await fetch("/api/chat/stop", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ runId: active.runId }),
    keepalive: options.keepalive,
  });
  const payload = await response.json().catch(() => null) as {
    ok?: unknown;
    stopped?: unknown;
    queued?: unknown;
    error?: unknown;
  } | null;
  if (response.ok && payload?.ok === true) {
    return {
      stopped: payload.stopped === true,
      queued: payload.queued === true,
    };
  }

  const detail = typeof payload?.error === "string"
    ? payload.error
    : `Stop request failed (${response.status}).`;
  throw new Error(`Could not stop the server-side response. ${detail}`);
}

type QuickChatStopOutcome =
  | { status: "stopped" }
  | { status: "queued" }
  | { status: "settled" }
  | { status: "failure"; cause: unknown };

function beginQuickChatStop(
  active: ActiveQuickChatSend,
  options: { keepalive?: boolean } = {},
): Promise<QuickChatStopOutcome> {
  const promiseField = options.keepalive
    ? "cleanupStopOutcomePromise"
    : "normalStopOutcomePromise";
  const existingPromise = active[promiseField];
  if (existingPromise) return existingPromise;
  if (options.keepalive) active.cleanupStopSent = true;
  const stopOutcomePromise = requestQuickChatStop(active, options).then(
    (outcome): QuickChatStopOutcome =>
      outcome.stopped
        ? { status: "stopped" }
        : outcome.queued
          ? { status: "queued" }
          : { status: "settled" },
    (cause): QuickChatStopOutcome => ({ status: "failure", cause }),
  );
  active[promiseField] = stopOutcomePromise;
  return stopOutcomePromise;
}

export type UseQuickChat = {
  familiars: Familiar[];
  selectedFamiliarId: string | null;
  setSelectedFamiliarId: (id: string | null) => void;
  selectedFamiliar: Familiar | null;
  projects: CaveProject[];
  projectsLoading: boolean;
  projectsError: string | null;
  projectLaunchReady: boolean;
  permissionMode: CommandPermissionMode;
  selectPermissionMode: (mode: CommandPermissionMode) => void;
  applySavedDefaultContext: () => void;
  /** Why an ordinary message cannot launch yet (no project chosen, access
   *  still loading, …) — the same text a refused send writes to `error`, so
   *  the composer can say it before the person presses Send. */
  projectLaunchMessage: string;
  selectedProjectRoot: string | null;
  setSelectedProjectRoot: (root: string | null) => void;
  draft: string;
  setDraft: (value: string) => void;
  /** The conversation so far — user + streamed familiar turns. */
  messages: QuickChatMessage[];
  /** True once the current thread has at least one turn. */
  hasThread: boolean;
  error: string | null;
  sessionId: string | null;
  sendState: QuickChatSendState;
  loading: boolean;
  /** Send the draft (plus any staged attachments). While a reply is already
   *  streaming the message is QUEUED instead of dropped, and auto-sends when
   *  the turn settles naturally. */
  send: (attachments?: ChatAttachment[], onAccepted?: () => void) => Promise<void>;
  /** Send an explicit text through the same pipeline as `send` (slash-command
   *  dispatch — e.g. a resolved skill invocation). Clears the draft. */
  sendText: (raw: string, attachments?: ChatAttachment[], intent?: QuickChatSendIntent, onAccepted?: () => void) => Promise<void>;
  /** Messages waiting behind the in-flight turn, in send order. */
  queued: QueuedQuickChatMessage[];
  removeQueued: (id: string) => void;
  /** Move a queued item to send next; when idle, send it immediately. */
  steerQueued: (id: string) => void;
  /** Append a local assistant-styled note (slash-command output). Never
   *  touches the daemon session. */
  note: (text: string) => void;
  /** Per-thread model override set via /model; cleared by newThread and when
   *  the thread's familiar changes. */
  modelOverride: string | null;
  setModelOverride: (id: string | null) => void;
  /** Capabilities and values negotiated for the currently selected model. */
  modelCapabilities: readonly ModelControlCapability[];
  modelControls: ModelControlValues;
  modelControlsLoading: boolean;
  /** The speeds this chat's model lists, and the one in use (null: Standard). */
  speed: ChatSpeed | null | undefined;
  speedValue: string | null;
  setSpeed: (value: string | null) => void;
  /** Said when a model without the chosen speed put the chat back to Standard. */
  speedNotice: string | null;
  dismissSpeedNotice: () => void;
  setModelControl: (family: ModelControlFamily, value: string) => void;
  cancel: () => void;
  /** Clear the conversation (keeps the familiar + control choices). */
  newThread: () => void;
  /** Re-send the most recent user turn, replacing the trailing reply. */
  regenerate: () => void;
};

export type UseQuickChatOptions = {
  /** Prefer this familiar (e.g. the workspace's active scope) over the
   *  saved default. The user's manual pick in the popover still
   *  wins once made. */
  preferredFamiliarId?: string | null;
  /** Defer the roster fetch until true (latched — flipping back to false does
   *  not unload). The in-app popover mounts closed at boot and shouldn't
   *  duplicate the workspace's own roster fetch; it passes its `open` flag.
   *  Defaults to true (the tray window loads immediately). */
  enabled?: boolean;
};

export function useQuickChat(options?: UseQuickChatOptions): UseQuickChat {
  const firstUse = useFirstUse();
  const defaultHydratedRef = useRef(false);
  const threadGenerationRef = useRef(0);
  const hydratedDefaultsKeyRef = useRef<string | null>(null);
  const [defaultDerived, setDefaultDerived] = useState(false);
  const [permissionMode, setPermissionMode] = useState<CommandPermissionMode>("read");
  const permissionModeRef = useRef(permissionMode);
  permissionModeRef.current = permissionMode;
  const preferredFamiliarId = options?.preferredFamiliarId ?? null;
  const enabled = options?.enabled ?? true;
  const [familiars, setFamiliars] = useState<Familiar[]>([]);
  const [selectedFamiliarId, setSelectedFamiliarId] = useState<string | null>(null);
  const [draftProjectRoot, setSelectedProjectRoot] = useState<string | null>();
  const { defaultId, pinnedIds } = useFamiliarProjectPreferences(selectedFamiliarId);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<QuickChatMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sendState, setSendState] = useState<QuickChatSendState>("idle");
  const [loading, setLoading] = useState(true);

  const activeSendRef = useRef<ActiveQuickChatSend | null>(null);
  // Retained after the active record is taken so synchronous cleanup settlement
  // cannot reset a replacement send to idle.
  const latestSendRunIdRef = useRef<string | null>(null);
  // The daemon session backing the visible thread (for context resume + the
  // Open-in-full-chat hand-off) and the familiar it belongs to.
  const sessionIdRef = useRef<string | null>(null);
  const threadFamiliarRef = useRef<string | null>(null);
  // Raw text of the last user turn, so `regenerate()` re-resolves any @mention.
  const lastUserPromptRef = useRef<string>("");
  // Monotonic id source for message keys (stable across renders).
  const msgSeqRef = useRef(0);
  // Once the user explicitly picks a familiar in the UI (or targets one with a
  // leading @mention), stop following the preferred (workspace-active)
  // familiar — their choice is stickier.
  const userPickedRef = useRef(false);
  // Latest preferred id for the one-shot roster load below (no effect re-run).
  const preferredRef = useRef<string | null>(preferredFamiliarId);
  preferredRef.current = preferredFamiliarId;
  // Mirror the current selection so pickFamiliar can detect a real change
  // without threading it through a state updater.
  const selectedIdRef = useRef<string | null>(selectedFamiliarId);
  selectedIdRef.current = selectedFamiliarId;
  // Roster-load bookkeeping: fire once (latched on `enabled`), abort via the
  // effect's own cleanup. `rosterLoadedRef` marks a COMPLETED load so the
  // cleanup can tell "hide mid-fetch" (un-latch, the re-run must refetch)
  // from "hide after success" (stay latched, the roster is already in state).
  const rosterStartedRef = useRef(false);
  const rosterLoadedRef = useRef(false);

  const nextId = useCallback((prefix: string) => `${prefix}-${msgSeqRef.current++}`, []);
  const {
    projects: scopedProjects,
    loading: projectsLoading,
    error: projectsError,
    loadedSuccessfully: projectsLoadedSuccessfully,
  } = useProjects({
    enabled: Boolean(selectedFamiliarId),
    familiarId: selectedFamiliarId,
  });
  const projects = useMemo(
    () => scopedProjects.filter((project) => project.access !== undefined).sort((a, b) => Number(pinnedIds.includes(b.id)) - Number(pinnedIds.includes(a.id))),
    [scopedProjects, pinnedIds],
  );
  const selectedProjectRoot = draftProjectRoot === undefined
    ? defaultFamiliarProject(projects, selectedFamiliarId, defaultId)?.root ?? null
    : draftProjectRoot;
  const selectedProjectRootRef = useRef<string | null>(selectedProjectRoot);
  selectedProjectRootRef.current = selectedProjectRoot;
  const selectedProject = useMemo(
    () =>
      selectedProjectRoot
        ? projects.find((project) => project.root === selectedProjectRoot) ?? null
        : null,
    [projects, selectedProjectRoot],
  );
  const defaultContextReady = Boolean(sessionId) || !defaultDerived || (!firstUse.error && firstUse.payload?.resolution.kind === "ready" && JSON.stringify(firstUse.payload.state.defaults) === hydratedDefaultsKeyRef.current);
  const projectLaunchReady =
    defaultContextReady &&
    firstUse.payload?.state.step === "complete" &&
    Boolean(selectedFamiliarId) &&
    (projectsLoadedSuccessfully && !projectsLoading && !projectsError && selectedProject?.access !== undefined);
  const projectLaunchMessage = firstUse.payload?.state.step !== "complete"
    ? "Complete the introduction in Cave before starting a run. Your draft is kept."
    : !defaultContextReady
      ? "Review the saved default context before starting this chat. Your draft is kept."
      : selectedProjectRoot && projectsLoadedSuccessfully && !selectedProject
      ? "The selected project is unavailable or access was revoked. Review the default context or choose an accessible project."
      : projectsLoading
    ? "Checking project access…"
    : projectsError
      ? "Projects are unavailable. Retry before starting chat."
      : !projectsLoadedSuccessfully
        ? "Checking project access…"
        : projects.length === 0
          ? "No accessible projects are available for this familiar."
          : "Choose a project this familiar can access before starting chat.";

  // Per-thread /model override — ref-mirrored so deliver() reads the latest
  // without re-identity, cleared whenever the thread resets or swaps familiar
  // (the override belongs to this thread's harness).
  const [modelOverride, setModelOverrideState] = useState<string | null>(null);
  const modelOverrideRef = useRef<string | null>(null);
  const [modelCapabilities, setModelCapabilities] = useState<readonly ModelControlCapability[]>([]);
  const [modelControls, setModelControls] = useState<ModelControlValues>({});
  const [modelControlsLoading, setModelControlsLoading] = useState(false);
  const modelControlsRef = useRef<ModelControlValues>({});
  const chatSpeed = useChatSpeed(selectedFamiliarId, sessionId);
  const { report: reportChatSpeed, adopt: adoptChatSpeed, current: currentChatSpeed, clearDraft: clearDraftSpeed } = chatSpeed;
  const lastUserIntentRef = useRef<QuickChatSendIntent>({ modelOverride: null, modelControls: {} });
  // Picks made before a model switch, carried onto the new model's levels once
  // its capability report arrives (the nearest level when its exact one is gone).
  const carriedModelControlsRef = useRef<ModelControlValues | null>(null);
  const setModelOverride = useCallback((id: string | null) => {
    modelOverrideRef.current = id;
    if (Object.keys(modelControlsRef.current).length > 0) {
      carriedModelControlsRef.current = { ...modelControlsRef.current };
    }
    // A model mutation is synchronous from the composer's point of view. Do
    // not let a first send race a late capability response for the previous
    // model and forward controls that the new model cannot accept.
    modelControlsRef.current = {};
    setModelControls({});
    reportChatSpeed(undefined);
    setModelOverrideState(id);
  }, [reportChatSpeed]);

  const setModelControl = useCallback((family: ModelControlFamily, value: string) => {
    const next = { ...modelControlsRef.current };
    if (value) next[family] = value;
    else delete next[family];
    modelControlsRef.current = next;
    setModelControls(modelControlsRef.current);
  }, []);

  // Local assistant-styled note (slash-command output like /help). Marked
  // `local` so it never anchors regenerate or a reply recommendation.
  const note = useCallback(
    (text: string) => {
      setMessages((prev) => [...prev, { id: nextId("n"), role: "assistant" as const, text, local: true }]);
    },
    [nextId],
  );

  // Messages queued behind an in-flight turn (ref-mirrored: the drain runs
  // inside the send chain, where state would be stale).
  const [queued, setQueued] = useState<QueuedQuickChatMessage[]>([]);
  const queuedRef = useRef<QueuedQuickChatMessage[]>([]);
  const sendTextRef = useRef<(
    raw: string,
    attachments?: ChatAttachment[],
    intent?: QuickChatSendIntent,
  ) => Promise<void>>(
    async () => {},
  );
  const removeQueued = useCallback((id: string) => {
    queuedRef.current = queuedRef.current.filter((item) => item.id !== id);
    setQueued(queuedRef.current);
  }, []);
  const steerQueued = useCallback((id: string) => {
    const index = queuedRef.current.findIndex((item) => item.id === id);
    if (index < 0) return;
    const next = queuedRef.current[index];
    if (!next) return;
    const rest = queuedRef.current.filter((item) => item.id !== id);
    // While a turn is in flight, steering reprioritizes the queue only.
    if (activeSendRef.current) {
      queuedRef.current = [next, ...rest];
      setQueued(queuedRef.current);
      return;
    }
    // Idle/stopped: steering also resumes delivery immediately.
    queuedRef.current = rest;
    setQueued(rest);
    void sendTextRef.current(next.text, next.attachments ?? [], {
      modelOverride: next.modelOverride ?? null,
      modelControls: next.modelControls ?? {},
    });
  }, []);
  // Files that rode with the last user turn, so regenerate() re-sends them.
  const lastUserAttachmentsRef = useRef<ChatAttachment[]>([]);

  const settleAcceptedStop = useCallback((activeSend: ActiveQuickChatSend): boolean => {
    if (activeSendRef.current !== activeSend) return false;
    // Follow-ups may still be validating defaults before a session is known.
    // An accepted Stop must refuse those pending admissions with the run.
    threadGenerationRef.current++;
    activeSendRef.current = null;
    activeSend.suppressSettlementUi = true;
    activeSend.controller.abort();
    setMessages((prev) =>
      prev.map((message) =>
        message.id === activeSend.assistantId && message.pending
          ? {
              ...message,
              pending: false,
              lifecycle: "cancelled",
              error: null,
              durationMs: message.startedAt ? Date.now() - Date.parse(message.startedAt) : undefined,
            }
          : message,
      ),
    );
    if (latestSendRunIdRef.current === activeSend.runId) {
      setSendState("idle");
    }
    return true;
  }, []);

  const reconcileStopOutcome = useCallback(
    (
      activeSend: ActiveQuickChatSend,
      promiseField: "normalStopOutcomePromise" | "cleanupStopOutcomePromise",
      stopOutcomePromise: Promise<QuickChatStopOutcome>,
      outcome: QuickChatStopOutcome,
    ) => {
      if (outcome.status === "stopped" || outcome.status === "queued") {
        settleAcceptedStop(activeSend);
        return;
      }
      const ownsActiveSend = activeSendRef.current === activeSend;
      if (
        activeSend[promiseField] === stopOutcomePromise
        && (
          promiseField === "normalStopOutcomePromise"
          || outcome.status === "failure"
        )
      ) {
        activeSend[promiseField] = undefined;
        if (promiseField === "cleanupStopOutcomePromise" && ownsActiveSend) {
          activeSend.cleanupStopSent = false;
        }
      }
      if (outcome.status !== "failure") return;

      console.error("[Quick Chat] Failed to stop server-side response:", outcome.cause);
      if (
        activeSend.suppressSettlementUi
        || !ownsActiveSend
        || latestSendRunIdRef.current !== activeSend.runId
      ) {
        return;
      }
      setError(
        outcome.cause instanceof Error
          ? outcome.cause.message
          : "Could not stop the server-side response.",
      );
    },
    [settleAcceptedStop],
  );

  const terminateActiveSend = useCallback(
    (
      options: {
        keepalive?: boolean;
        suppressSettlementUi?: boolean;
      },
    ): ActiveQuickChatSend | null => {
      threadGenerationRef.current++;
      const activeSend = activeSendRef.current;
      if (!activeSend) return null;

      const cleanupStopOutcomePromise = options.keepalive
        ? beginQuickChatStop(activeSend, { keepalive: true })
        : undefined;
      // Claim this exact record before any async work or abort callbacks run.
      // Every reset path shares this take, so only its first caller can issue
      // Stop and a late completion cannot clear a replacement send.
      activeSendRef.current = null;
      activeSend.suppressSettlementUi = options.suppressSettlementUi === true;
      if (cleanupStopOutcomePromise) {
        void cleanupStopOutcomePromise.then((outcome) => {
          reconcileStopOutcome(
            activeSend,
            "cleanupStopOutcomePromise",
            cleanupStopOutcomePromise,
            outcome,
          );
        });
      }
      activeSend.controller.abort();
      return activeSend;
    },
    [reconcileStopOutcome],
  );

  // Clear the conversation; keeps the familiar + control choices intact.
  const newThread = useCallback(() => {
    threadGenerationRef.current++;
    terminateActiveSend({
      keepalive: true,
      suppressSettlementUi: true,
    });
    latestSendRunIdRef.current = null;
    sessionIdRef.current = null;
    threadFamiliarRef.current = null;
    lastUserPromptRef.current = "";
    lastUserAttachmentsRef.current = [];
    lastUserIntentRef.current = { modelOverride: null, modelControls: {} };
    modelOverrideRef.current = null;
    modelControlsRef.current = {};
    queuedRef.current = [];
    setQueued([]);
    setModelOverrideState(null);
    setModelCapabilities([]);
    setModelControls({});
    clearDraftSpeed();
    selectedProjectRootRef.current = null;
    setSelectedProjectRoot(undefined);
    setDefaultDerived(false);
    setSessionId(null);
    setMessages([]);
    setError(null);
    setSendState("idle");
    try { setPermissionMode(readChatComposerPrefs(window.localStorage).permissionMode); } catch { setPermissionMode("read"); }
  }, [clearDraftSpeed, terminateActiveSend]);

  useEffect(() => {
    if (!enabled || rosterStartedRef.current) return;
    rosterStartedRef.current = true;
    const controller = new AbortController();
    setLoading(true);
    void (async () => {
      try {
        const res = await fetch("/api/familiars", { signal: controller.signal });
        if (!res.ok) {
          // Prefer the route's actionable message (e.g. the hub-auth 401
          // "reconnect to refresh your token" hint) over a bare status code.
          let message = `Failed to load familiars (${res.status}).`;
          try {
            const body = (await res.clone().json()) as { error?: string };
            if (body?.error) message = body.error;
          } catch {
            // non-JSON body — keep the status-code fallback
          }
          throw new Error(message);
        }
        const json = await res.json();
        if (controller.signal.aborted) return;
        const next = (json?.familiars ?? []) as Familiar[];
        const preferred = preferredRef.current;
        rosterLoadedRef.current = true;
        setError(null);
        setFamiliars(next);
        // A supplied workspace actor is explicit; recency and roster order
        // cannot replace an unavailable configured identity.
        if (preferred) setSelectedFamiliarId(preferred);
      } catch (err) {
        if (!controller.signal.aborted) {
          // Un-latch so closing and reopening retries a failed load (the
          // roster route can flake) instead of wedging on the error forever.
          rosterStartedRef.current = false;
          setError((err as Error)?.message ?? "Failed to load familiars.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => {
      // Suspense hide / StrictMode re-runs this effect with REFS PRESERVED
      // (setup → cleanup → setup). Abort the in-flight load, and un-latch
      // unless a load already completed — otherwise the re-run early-returns
      // on the stale latch and the pane shows "Loading…" forever. Hit for
      // real: a tab pane mounted after boot suspends on a cold chunk, the
      // hide aborted its roster fetch, and the reveal never refetched.
      controller.abort();
      if (!rosterLoadedRef.current) rosterStartedRef.current = false;
    };
  }, [enabled]);

  // Follow the workspace's active familiar as it changes — until the user has
  // explicitly picked one in the popover (their choice then sticks).
  useEffect(() => {
    if (!preferredFamiliarId || userPickedRef.current) return;
    if (!familiars.some((familiar) => familiar.id === preferredFamiliarId)) return;
    setSelectedFamiliarId(preferredFamiliarId);
  }, [preferredFamiliarId, familiars]);

  // A BFCache page remains live: wait for the authoritative Stop outcome before
  // changing its stream. A discarded page can abort immediately because its UI
  // cannot be restored. Cleanup reuses any keepalive already started here.
  useEffect(() => {
    const stopForPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) {
        const activeSend = activeSendRef.current;
        if (!activeSend || activeSend.cleanupStopSent) return;
        const stopOutcomePromise = beginQuickChatStop(activeSend, {
          keepalive: true,
        });
        void stopOutcomePromise.then((outcome) => {
          reconcileStopOutcome(
            activeSend,
            "cleanupStopOutcomePromise",
            stopOutcomePromise,
            outcome,
          );
        });
        return;
      }
      terminateActiveSend({
        keepalive: true,
        suppressSettlementUi: true,
      });
    };
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", stopForPageHide);
    }
    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", stopForPageHide);
      }
      terminateActiveSend({
        keepalive: true,
        suppressSettlementUi: true,
      });
    };
  }, [reconcileStopOutcome, terminateActiveSend]);

  const selectedFamiliar = useMemo(
    () => familiars.find((familiar) => familiar.id === selectedFamiliarId) ?? null,
    [familiars, selectedFamiliarId],
  );

  // Quick Chat uses the same model-state endpoint as full Chat. A model pick
  // is sent as a read-only preview so native versus prompt-only controls are
  // negotiated before the next turn, while stale familiar/model responses are
  // discarded by the scoped key.
  useEffect(() => {
    const familiarId = selectedFamiliarId;
    if (!familiarId) {
      setModelCapabilities([]);
      setModelControls({});
      modelControlsRef.current = {};
      setModelControlsLoading(false);
      return;
    }
    const selectedModel = modelOverrideRef.current;
    const requestKey = `${familiarId}\u0000${selectedModel ?? "<familiar>"}\u0000${sessionId ?? ""}`;
    const controller = new AbortController();
    setModelCapabilities([]);
    modelControlsRef.current = {};
    setModelControls({});
    setModelControlsLoading(true);
    const params = new URLSearchParams({ familiarId });
    if (sessionId) params.set("sessionId", sessionId);
    if (selectedModel !== null) params.set("model", selectedModel);
    void fetch(`/api/chat/model-state?${params.toString()}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { controls?: unknown } | null) => {
        if (controller.signal.aborted) return;
        const currentKey = `${selectedFamiliarId}\u0000${modelOverrideRef.current ?? "<familiar>"}\u0000${sessionId ?? ""}`;
        if (currentKey !== requestKey) return;
        const controls = Array.isArray(json?.controls)
          ? json.controls.filter((value): value is ModelControlCapability => Boolean(
              value && typeof value === "object" &&
              typeof (value as ModelControlCapability).family === "string" &&
              typeof (value as ModelControlCapability).label === "string" &&
              Array.isArray((value as ModelControlCapability).values),
            ))
          : [];
        setModelCapabilities(controls);
        reportChatSpeed(json ? parseChatSpeed(json) : undefined);
        setModelControlsLoading(false);
        const carried = carriedModelControlsRef.current;
        carriedModelControlsRef.current = null;
        if (carried && controls.length > 0) {
          modelControlsRef.current = carryModelControlValues(controls, carried).values;
          setModelControls(modelControlsRef.current);
        }
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setModelCapabilities([]);
        modelControlsRef.current = {};
        setModelControls({});
        reportChatSpeed(undefined);
        setModelControlsLoading(false);
      });
    return () => controller.abort();
  }, [selectedFamiliarId, selectedFamiliar?.harness, selectedFamiliar?.model, modelOverride, reportChatSpeed, sessionId]);

  const applySavedDefaultContext = useCallback(() => {
    const payload = firstUse.payload;
    if (!payload || payload.resolution.kind !== "ready" || !payload.project || sessionIdRef.current) return;
    const defaults = payload.resolution.context;
    if (!familiars.some((familiar) => familiar.id === defaults.actingFamiliarId)) return;
    defaultHydratedRef.current = true;
    hydratedDefaultsKeyRef.current = JSON.stringify(payload.state.defaults);
    setDefaultDerived(true);
    try { setPermissionMode(readChatComposerPrefs(window.localStorage).permissionMode); } catch { setPermissionMode(payload.state.permissionMode ?? "read"); }
    selectedIdRef.current = defaults.actingFamiliarId;
    selectedProjectRootRef.current = payload.project.root;
    setSelectedFamiliarId(defaults.actingFamiliarId);
    setSelectedProjectRoot(payload.project.root);
    setError(null);
  }, [firstUse.payload, familiars]);

  useEffect(() => {
    if (defaultHydratedRef.current || userPickedRef.current || preferredFamiliarId || sessionId) return;
    const actor = firstUse.payload?.state.defaults?.actingFamiliarId;
    if (!actor || !familiars.some(familiar => familiar.id === actor)) return;
    defaultHydratedRef.current = true;
    hydratedDefaultsKeyRef.current = JSON.stringify(firstUse.payload?.state.defaults);
    setDefaultDerived(true);
    selectedIdRef.current = actor;
    setSelectedFamiliarId(actor);
  }, [preferredFamiliarId, sessionId, firstUse.payload, familiars]);

  useEffect(() => {
    const restoreMode = () => setPermissionMode(readChatAccess(window.localStorage, sessionId));
    setPermissionMode(bindChatAccess(window.localStorage, sessionId));
    return subscribeChatAccess(sessionId, restoreMode);
  }, [firstUse.loaded, sessionId]);

  function selectPermissionMode(mode: CommandPermissionMode) {
    chooseChatAccess(sessionId, mode);
    permissionModeRef.current = mode;
    setPermissionMode(mode);
  }

  const validateDefaultContext = useCallback(async () => {
    if (sessionIdRef.current || !defaultDerived) return true;
    const latest = await firstUse.verify();
    if (!latest || latest.resolution.kind !== "ready" || JSON.stringify(latest.state.defaults) !== hydratedDefaultsKeyRef.current) {
      setError("Couldn't verify the saved default context. Review it in Cave; your draft is kept.");
      return false;
    }
    return true;
  }, [defaultDerived, firstUse.verify]);

  // Stream one reply for a resolved target, appending a pending assistant turn
  // and filling it as tokens arrive. `resume` continues the current daemon
  // session so follow-ups keep their context. Returns how the turn ended so
  // the send chain knows whether to drain the queue: "done" is a natural
  // completion; "stopped" is an abort or a failure (both park the queue).
  const deliver = useCallback(
    async (
      target: QuickChatTarget,
      resume: boolean,
      attachments: ChatAttachment[] = [],
      intent: QuickChatSendIntent = {
        modelOverride: modelOverrideRef.current,
        modelControls: modelControlsRef.current,
      },
    ): Promise<"done" | "stopped"> => {
      if (!firstUse.ensureIntroduction() || !target.familiarId) return "stopped";
      if (!projectLaunchReady || !selectedProjectRoot || target.familiarId !== selectedIdRef.current) {
        setError(projectLaunchMessage);
        return "stopped";
      }
      setSelectedProjectRoot(selectedProjectRoot);
      // The speed is the chat's own, so a retry or a queued message uses what
      // it shows now (#7104). A message to another familiar starts at Standard.
      const outgoingModelControls = sendSpeedControls(
        intent.modelControls, currentChatSpeed(), selectedFamiliar?.harness);
      const assistantId = nextId("a");
      const startedAt = new Date().toISOString();
      const controller = new AbortController();
      const runId = crypto.randomUUID();
      const activeSend: ActiveQuickChatSend = {
        assistantId,
        controller,
        runId,
        sessionId: resume ? sessionIdRef.current : null,
        cleanupStopSent: false,
      };
      activeSendRef.current = activeSend;
      latestSendRunIdRef.current = runId;
      setMessages((prev) => [
        ...prev,
        {
          id: assistantId,
          role: "assistant",
          text: "",
          pending: true,
          lifecycle: "streaming",
          startedAt,
          error: null,
        },
      ]);
      setSendState("sending");

      const canPublish = () => !controller.signal.aborted && activeSendRef.current === activeSend;
      const updateAssistant = (patch: Partial<Pick<QuickChatMessage, "text" | "responseMetadata">>) => {
        if (!canPublish()) return;
        setMessages((previous) => previous.map((message) =>
          message.id === assistantId ? { ...message, ...patch } : message
        ));
      };
      let result: Awaited<ReturnType<typeof streamFamiliarText>>;
      try {
        result = await streamFamiliarText({
          familiarId: target.familiarId,
          prompt: target.prompt,
          projectRoot: selectedProjectRoot,
          permissionMode: intent.permissionMode ?? permissionModeRef.current,
          // Staged files: the bridge composes the prompt (text inlined, image
          // payloads written to temp files the harness can Read) — send-body
          // stripping mirrors the main chat composer.
          ...(attachments.length
            ? { attachments: stripPreviewOnlyAttachmentFieldsKeepingImages(attachments) }
            : {}),
          sessionId: resume ? sessionIdRef.current ?? undefined : undefined,
          // /model pick — session-scoped so the resumed thread stays on the
          // chosen model (re-sent per turn; idempotent on the bridge).
          ...(intent.modelOverride !== null
            ? {
                modelOverride: intent.modelOverride,
                modelOverrideScope: intent.modelOverride === "" ? "runtime-default" as const : "session" as const,
              }
            : {}),
          ...(Object.keys(outgoingModelControls).length
            ? { modelControls: outgoingModelControls }
            : {}),
          runId,
          signal: controller.signal,
          // Capture the backing session the moment the bridge announces it —
          // if the user stops the stream mid-turn, the thread stays resumable
          // and Open-in-full-chat still works. The aborted guard keeps a late
          // frame from resurrecting a session newThread() just cleared.
          onSession: (sid) => {
            if (!canPublish()) return;
            activeSend.sessionId = sid;
            sessionIdRef.current = sid;
            adoptChatSpeed(sid);
            setSessionId(sid);
          },
          onText: (text) => updateAssistant({ text }),
          onResponseMetadata: (responseMetadata) => updateAssistant({ responseMetadata }),
        });
      } catch (err) {
        // A mid-stream abort (Stop / unmount) rejects the reader; keep whatever
        // streamed so far and only surface non-abort failures.
        const ownsActiveSend = activeSendRef.current === activeSend;
        if (ownsActiveSend) activeSendRef.current = null;
        const aborted = controller.signal.aborted;
        if (!ownsActiveSend && !aborted) return "stopped";
        if (activeSend.suppressSettlementUi) return "stopped";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  pending: false,
                  lifecycle: aborted ? "cancelled" : "failed",
                  durationMs: m.startedAt ? Date.now() - Date.parse(m.startedAt) : undefined,
                  error: aborted ? null : (err as Error)?.message ?? "Generation failed.",
                }
              : m,
          ),
        );
        if (ownsActiveSend) setSendState("idle");
        return "stopped";
      }

      const awaitedStopOutcomePromises = new Set<Promise<QuickChatStopOutcome>>();
      while (activeSendRef.current === activeSend) {
        const stopOutcomePromises = [
          activeSend.normalStopOutcomePromise,
          activeSend.cleanupStopOutcomePromise,
        ].filter(
          (promise): promise is Promise<QuickChatStopOutcome> =>
            promise !== undefined && !awaitedStopOutcomePromises.has(promise),
        );
        if (stopOutcomePromises.length === 0) break;
        stopOutcomePromises.forEach((promise) => {
          awaitedStopOutcomePromises.add(promise);
        });
        const stopOutcomes = await Promise.all(stopOutcomePromises);
        if (
          stopOutcomes.some(
            (outcome) => outcome.status === "stopped" || outcome.status === "queued",
          )
        ) {
          settleAcceptedStop(activeSend);
          return "stopped";
        }
      }

      const ownsActiveSend = activeSendRef.current === activeSend;
      if (ownsActiveSend) activeSendRef.current = null;
      if (!ownsActiveSend || controller.signal.aborted) {
        if (activeSend.suppressSettlementUi) return "stopped";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  pending: false,
                  lifecycle: "cancelled",
                  durationMs: m.startedAt ? Date.now() - Date.parse(m.startedAt) : undefined,
                  error: null,
                }
              : m,
          ),
        );
        if (ownsActiveSend) setSendState("idle");
        return "stopped";
      }
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                text: result.text,
                error: result.error,
                pending: false,
                lifecycle: result.error ? "failed" : "complete",
                durationMs: m.startedAt ? Date.now() - Date.parse(m.startedAt) : undefined,
              }
            : m,
        ),
      );
      if (ownsActiveSend) setSendState(result.error ? "idle" : "done");
      return result.error ? "stopped" : "done";
    },
    [
      nextId,
      firstUse.ensureIntroduction,
      validateDefaultContext,
      projectLaunchMessage,
      projectLaunchReady,
      selectedProjectRoot,
      selectedFamiliar?.harness,
      adoptChatSpeed,
      currentChatSpeed,
      settleAcceptedStop,
    ],
  );

  // Full send pipeline for an explicit text — `send()` feeds it the draft;
  // slash dispatch (skill invocations) feeds it a built prompt directly.
  // Self-reference (assigned below) so the queue drain re-enters the pipeline
  // without a stale closure.
  const sendText = useCallback(
    async (
      raw: string,
      attachments: ChatAttachment[] = [],
      requestedIntent?: QuickChatSendIntent,
      onAccepted?: () => void,
    ) => {
      const requestedMode = requestedIntent?.permissionMode ?? permissionModeRef.current;
      const generation = threadGenerationRef.current;
      const context = `${selectedIdRef.current}\0${selectedProjectRootRef.current}`;
      if (!firstUse.ensureIntroduction() || !(await validateDefaultContext())) return;
      if (threadGenerationRef.current !== generation || context !== `${selectedIdRef.current}\0${selectedProjectRootRef.current}`) return;
      const target = resolveQuickChatTarget(raw, familiars, selectedFamiliarId);
      // Attachment-only sends are legal — the bridge builds a "review the
      // attached files" prompt server-side. Only the empty-prompt error is
      // forgiven; an unknown @mention or an empty roster still surfaces.
      const blocking =
        target.error && !(target.familiarId && attachments.length > 0) ? target.error : null;
      setError(blocking);
      if (blocking || !target.familiarId) return;

      // A leading @mention can switch familiars, but the selected project was
      // authorized for the previous one. Change scope and preserve the draft;
      // the user must choose from the new familiar's freshly filtered list
      // before any optimistic turn or server request exists.
      if (target.familiarId !== selectedFamiliarId && !activeSendRef.current) {
        userPickedRef.current = true;
        setDefaultDerived(false);
        newThread();
        selectedIdRef.current = target.familiarId;
        setSelectedFamiliarId(target.familiarId);
        selectedProjectRootRef.current = null;
        setSelectedProjectRoot(undefined);
        writeLastFamiliar(target.familiarId);
        setDraft(raw);
        setError("Familiar changed. Review the project before sending.");
        return;
      }

      if (!projectLaunchReady) {
        setError(projectLaunchMessage);
        return;
      }
      const intent = { ...(requestedIntent ?? { modelOverride: modelOverrideRef.current, modelControls: { ...modelControlsRef.current } }), permissionMode: requestedMode };
      // A turn is already streaming: QUEUE the message instead of dropping it
      // (the old behavior) — it auto-sends, in order, when the reply settles
      // naturally. Stop parks the queue, so a cancel never fires a surprise
      // follow-up; the next manual send resumes draining. A queued @mention
      // switches scope only when it reaches this pipeline again while idle.
      if (activeSendRef.current) {
        if (!raw.trim() && attachments.length === 0) return;
        const item: QueuedQuickChatMessage = {
          id: nextId("q"),
          text: raw,
          ...(attachments.length ? { attachments } : {}),
          permissionMode: intent.permissionMode,
          modelOverride: intent.modelOverride,
          ...(Object.keys(intent.modelControls).length
            ? { modelControls: { ...intent.modelControls } }
            : {}),
        };
        queuedRef.current = [...queuedRef.current, item];
        setQueued(queuedRef.current);
        setDraft((current) => current === raw ? "" : current);
        onAccepted?.();
        return;
      }

      // A leading @mention (or picker change) that swaps familiar starts a fresh
      // thread — a resumed session belongs to the previous familiar.
      const sameFamiliar = threadFamiliarRef.current === target.familiarId;
      const resume = sameFamiliar && sessionIdRef.current != null;
      if (!sameFamiliar) {
        sessionIdRef.current = null;
        setSessionId(null);
        if (threadFamiliarRef.current) setMessages([]);
        // A /model pick belongs to the previous thread's harness.
        modelOverrideRef.current = null;
        setModelOverrideState(null);
      }
      threadFamiliarRef.current = target.familiarId;
      // Targeting a familiar by @mention is as deliberate as picking it in the
      // dropdown — stop following the workspace-active familiar afterwards.
      if (target.mention) userPickedRef.current = true;

      const userText = raw.trim();
      lastUserPromptRef.current = raw;
      lastUserAttachmentsRef.current = attachments;
      lastUserIntentRef.current = {
        permissionMode: intent.permissionMode,
        modelOverride: intent.modelOverride,
        modelControls: { ...intent.modelControls },
      };
      setDraft((current) => current === raw ? "" : current);
      setSelectedFamiliarId(target.familiarId);
      writeLastFamiliar(target.familiarId);
      setMessages((prev) => [
        ...prev,
        {
          id: nextId("u"),
          role: "user",
          text: userText,
          ...(attachments.length ? { attachments } : {}),
        },
      ]);

      onAccepted?.();
      const status = await deliver(target, resume, attachments, intent);
      // Natural completion drains the next queued message; a Stop or a failed
      // turn parks the queue (its chips stay visible for remove-or-resume).
      if (status === "done") {
        const [next, ...rest] = queuedRef.current;
        if (next) {
          queuedRef.current = rest;
          setQueued(rest);
          await sendTextRef.current(next.text, next.attachments ?? [], {
            permissionMode: next.permissionMode,
            modelOverride: next.modelOverride ?? null,
            modelControls: next.modelControls ?? {},
          });
        }
      }
    },
    [
      deliver,
      familiars,
      newThread,
      nextId,
      firstUse.ensureIntroduction,
      validateDefaultContext,
      projectLaunchMessage,
      projectLaunchReady,
      selectedFamiliarId,
    ],
  );
  sendTextRef.current = sendText;

  const send = useCallback(
    async (attachments: ChatAttachment[] = [], onAccepted?: () => void) => {
      await sendText(draft, attachments, undefined, onAccepted);
    },
    [draft, sendText],
  );

  const regenerate = useCallback(() => {
    const prompt = lastUserPromptRef.current;
    if (!prompt || sendState === "sending" || activeSendRef.current) return;
    if (!projectLaunchReady) {
      setError(projectLaunchMessage);
      return;
    }
    const target = resolveQuickChatTarget(prompt, familiars, selectedFamiliarId);
    if (target.error || !target.familiarId) return;
    // Drop the trailing assistant turn(s) after the last user turn, then re-run.
    setMessages((prev) => {
      let cut = prev.length;
      for (let i = prev.length - 1; i >= 0; i--) {
        if (prev[i].role === "user") {
          cut = i + 1;
          break;
        }
      }
      return prev.slice(0, cut);
    });
    const resume = threadFamiliarRef.current === target.familiarId && sessionIdRef.current != null;
    void deliver(target, resume, lastUserAttachmentsRef.current, {
      modelOverride: lastUserIntentRef.current.modelOverride,
      modelControls: { ...lastUserIntentRef.current.modelControls },
    });
  }, [
    deliver,
    familiars,
    projectLaunchMessage,
    projectLaunchReady,
    selectedFamiliarId,
    sendState,
  ]);

  const cancel = useCallback(() => {
    const activeSend = activeSendRef.current;
    if (!activeSend) return;
    setError(null);

    const stopOutcomePromise = beginQuickChatStop(activeSend);
    void stopOutcomePromise.then((outcome) => {
      reconcileStopOutcome(
        activeSend,
        "normalStopOutcomePromise",
        stopOutcomePromise,
        outcome,
      );
    });
  }, [reconcileStopOutcome]);

  // Manual picks flow through here: they override the workspace-active default
  // from then on, and switching to a different familiar starts a fresh thread.
  const pickFamiliar = useCallback(
    (id: string | null) => {
      userPickedRef.current = true;
      setDefaultDerived(false);
      if (selectedIdRef.current !== id) {
        newThread();
        selectedProjectRootRef.current = null;
        setSelectedProjectRoot(undefined);
      }
      selectedIdRef.current = id;
      setSelectedFamiliarId(id);
    },
    [newThread],
  );
  const pickProjectRoot = useCallback(
    (root: string | null) => {
      userPickedRef.current = true;
      setDefaultDerived(false);
      if (sessionIdRef.current || activeSendRef.current) return;
      selectedProjectRootRef.current = root;
      setSelectedProjectRoot(root);
    },
    [],
  );

  return {
    familiars,
    selectedFamiliarId,
    setSelectedFamiliarId: pickFamiliar,
    selectedFamiliar,
    projects,
    projectsLoading,
    projectsError,
    projectLaunchReady,
    projectLaunchMessage,
    permissionMode,
    selectPermissionMode,
    applySavedDefaultContext,
    selectedProjectRoot,
    setSelectedProjectRoot: pickProjectRoot,
    draft,
    setDraft,
    messages,
    hasThread: messages.length > 0,
    error: error ?? (projectsError ? "Projects are unavailable. Retry before starting chat." : null),
    sessionId,
    sendState,
    loading,
    send,
    sendText,
    queued,
    removeQueued,
    steerQueued,
    note,
    modelOverride,
    setModelOverride,
    modelCapabilities,
    modelControls,
    modelControlsLoading,
    speed: chatSpeed.speed,
    speedValue: chatSpeed.value,
    setSpeed: chatSpeed.choose,
    speedNotice: chatSpeed.notice,
    dismissSpeedNotice: chatSpeed.dismissNotice,
    setModelControl,
    cancel,
    newThread,
    regenerate,
  };
}
