"use client";

import { FirstFamiliarJustCreated } from "./first-familiar-context";
import { getOnboardingBootstrapStatusSnapshot } from "@/lib/onboarding-bootstrap-status";
import { CHAT_REPLY_COMPLETED_EVENT, SETUP_BACKGROUNDED_EVENT } from "@/lib/setup-events";
import { FIRST_REPLY_AT_KEY } from "@/lib/first-run-stamps";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { parseFirstUseState, type FirstUseAction, type FirstUseContextResolution, type FirstUseState } from "@/lib/first-use";
import type { CaveProject } from "@/lib/cave-projects-types";
import type { EffectiveProjectAccess } from "@/lib/project-access-levels";
import { useAnnouncer } from "@/components/ui/live-region";
import { CHAT_COMPOSER_PREFS_CHANGED_EVENT, restoreReviewedPermissionMode } from "@/lib/chat-composer-prefs";
import { FIRST_USE_OPEN_EVENT, publishFirstUseExecutionState } from "@/lib/first-use-execution";

export type FirstUsePayload = {
  state: FirstUseState;
  resolution: FirstUseContextResolution;
  project: CaveProject | null;
  access: Array<EffectiveProjectAccess & { familiarId: string; supreme: boolean }>;
  starterRoot?: string;
};

type FirstUseContextValue = {
  payload: FirstUsePayload | null;
  loaded: boolean;
  error: string | null;
  busy: boolean;
  open: boolean;
  openGuide: () => void;
  closeGuide: () => void;
  suppressGuide: () => void;
  suppressed: boolean;
  conversationUsed: boolean;
  refresh: () => Promise<FirstUsePayload | null>;
  /** Like `refresh`, but asks again when a newer read (a window focus, say)
   *  overtook this one. Null means the check really failed (#7065). */
  verify: () => Promise<FirstUsePayload | null>;
  mutate: (action: FirstUseAction, expectedRevision?: number) => Promise<boolean>;
  ensureIntroduction: () => boolean;
};

/** True when the getting-started nudge has nothing to say. The nudge and the
 *  code that decides whether to load it share this, so the two cannot drift
 *  (#6813). */
export function firstUseNudgeHidden(firstUse: Pick<FirstUseContextValue, "payload" | "loaded" | "error" | "suppressed" | "conversationUsed">): boolean {
  const repair = firstUse.payload?.resolution.kind === "repair" ? firstUse.payload.resolution.message : null;
  const complete = firstUse.payload?.state.step === "complete";
  return firstUse.suppressed || (!firstUse.loaded && !firstUse.error) || (firstUse.conversationUsed && complete && !repair && !firstUse.error);
}

async function fetchOnboardingJourney(): Promise<{ ok: true; payload: FirstUsePayload } | { ok: false; error: string }> {
  try {
    const response = await fetch("/api/onboarding/journey", { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      return { ok: false, error: data.error ?? "Couldn't restore the introduction. Retry." };
    }
    const payload: FirstUsePayload = { ...data, state: parseFirstUseState(data.state) };
    return { ok: true, payload };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : "Couldn't restore the introduction. Retry." };
  }
}

async function postOnboardingJourney(
  revision: number,
  action: FirstUseAction,
): Promise<{ ok: true; payload: Omit<FirstUsePayload, "starterRoot"> } | { ok: false; code?: string; error: string }> {
  try {
    const response = await fetch("/api/onboarding/journey", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision, action }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      return {
        ok: false,
        code: typeof data.code === "string" ? data.code : undefined,
        error: data.error ?? "Couldn't save introduction progress. Retry.",
      };
    }
    const payload: Omit<FirstUsePayload, "starterRoot"> = { ...data, state: parseFirstUseState(data.state) };
    return { ok: true, payload };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : "Couldn't save introduction progress. Retry." };
  }
}

function readSuppressedPref(): boolean {
  try {
    return window.localStorage.getItem("cave:first-use:suppressed") === "1";
  } catch {
    return false;
  }
}

function writeStorageFlag(key: string): void {
  try {
    window.localStorage.setItem(key, "1");
  } catch { /* Keep the current visit. */ }
}

function syncReviewedPermissionMode(state: ReturnType<typeof parseFirstUseState>): void {
  try {
    if (state.defaults && restoreReviewedPermissionMode(window.localStorage, state.permissionMode ?? "read")) {
      window.dispatchEvent(new Event(CHAT_COMPOSER_PREFS_CHANGED_EVENT));
    }
  } catch { /* The guide reports unavailable persistence before access review. */ }
}

function readSavedConversationUsed(key: string): boolean {
  try {
    return Boolean(localStorage.getItem(key) || localStorage.getItem(FIRST_REPLY_AT_KEY));
  } catch {
    return false;
  }
}

/** A check is overtaken once per window focus, so a few tries are plenty. */
const VERIFY_ATTEMPTS = 4;
const FirstUseContext = createContext<FirstUseContextValue | null>(null);

export function FirstUseProvider({ children }: { children: ReactNode }) {
  const [payload, setPayload] = useState<FirstUsePayload | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [conversationUsed, setConversationUsed] = useState(false);
  const [suppressed, setSuppressed] = useState(false);
  const suppressionRef = useRef(false);
  const [open, setOpen] = useState(false);
  const payloadRef = useRef(payload);
  useEffect(() => {
    payloadRef.current = payload;
  }, [payload]);
  const requestId = useRef(0);
  const justCreated = useContext(FirstFamiliarJustCreated);
  const firstLoad = useRef(!justCreated);
  const { announce } = useAnnouncer();

  useEffect(() => {
    const key = "cave:first-use:conversation-used";
    if (readSavedConversationUsed(key)) setConversationUsed(true);
    const onReply = () => {
      setConversationUsed(true);
      writeStorageFlag(key);
    };
    window.addEventListener(CHAT_REPLY_COMPLETED_EVENT, onReply);
    return () => window.removeEventListener(CHAT_REPLY_COMPLETED_EVENT, onReply);
  }, []);

  const refresh = useCallback(async () => {
    const generation = ++requestId.current;
    const result = await fetchOnboardingJourney();
    if (!result.ok) {
      if (generation === requestId.current) {
        setError(result.error);
        setLoaded(true);
      }
      return null;
    }
    const next = result.payload;
    if (generation !== requestId.current || next.state.revision < (payloadRef.current?.state.revision ?? -1)) return null;
    const prev = payloadRef.current;
    const unchanged = prev !== null
      && prev.state.revision === next.state.revision
      && prev.starterRoot === next.starterRoot
      && JSON.stringify(prev.state) === JSON.stringify(next.state);
    if (!unchanged) {
      payloadRef.current = next;
      publishFirstUseExecutionState(next.state);
      syncReviewedPermissionMode(next.state);
      setPayload(next);
    }
    setError(null);
    setLoaded(true);
    const bootstrapStatus = getOnboardingBootstrapStatusSnapshot().state?.status;
    if (firstLoad.current && !suppressionRef.current && next.state.revision === 0 && bootstrapStatus !== "running" && bootstrapStatus !== "failed") setOpen(true);
    firstLoad.current = false;
    return next;
  }, []);

  const verify = useCallback(async () => {
    let fresh: FirstUsePayload | null = null;
    for (let attempt = 0; attempt < VERIFY_ATTEMPTS; attempt++) {
      const generation = requestId.current + 1;
      fresh = await refresh();
      if (fresh || requestId.current === generation) break;
    }
    return fresh;
  }, [refresh]);

  useEffect(() => {
    suppressionRef.current = readSuppressedPref();
    setSuppressed(suppressionRef.current);
    // Backgrounding local setup returns to the workspace. Leave its progress
    // and Retry action reachable even if the introduction request is in flight.
    const onSetupBackgrounded = () => {
      firstLoad.current = false;
      setOpen(false);
    };
    window.addEventListener(SETUP_BACKGROUNDED_EVENT, onSetupBackgrounded);
    void refresh();
    return () => window.removeEventListener(SETUP_BACKGROUNDED_EVENT, onSetupBackgrounded);
  }, [refresh]);
  useEffect(() => {
    let lastFocusRefreshAt = 0;
    const reload = () => { void refresh(); };
    const reloadOnFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefreshAt < 10_000) return;
      lastFocusRefreshAt = now;
      void refresh();
    };
    window.addEventListener("cave:project-access-changed", reload);
    window.addEventListener("focus", reloadOnFocus);
    const show = () => setOpen(true);
    window.addEventListener(FIRST_USE_OPEN_EVENT, show);
    return () => { window.removeEventListener("cave:project-access-changed", reload); window.removeEventListener("focus", reloadOnFocus); window.removeEventListener(FIRST_USE_OPEN_EVENT, show); };
  }, [refresh]);

  const mutate = useCallback(async (action: FirstUseAction, expectedRevision?: number) => {
    const current = payloadRef.current;
    if (!current) return false;
    setBusy(true);
    setError(null);
    ++requestId.current;
    const result = await postOnboardingJourney(expectedRevision ?? current.state.revision, action);
    if (!result.ok) {
      if (result.code === "first_use_changed") await refresh();
      setError(result.error);
      announce(result.error, "assertive");
      setBusy(false);
      return false;
    }
    const next: FirstUsePayload = { ...result.payload, starterRoot: current.starterRoot };
    ++requestId.current;
    if (next.state.revision < (payloadRef.current?.state.revision ?? -1)) {
      const message = "The introduction changed in another window. Review the current context before continuing.";
      setError(message);
      announce(message, "assertive");
      setBusy(false);
      return false;
    }
    payloadRef.current = next;
    publishFirstUseExecutionState(next.state);
    setPayload(next);
    announce(next.state.step === "complete" ? "Introduction complete. Your default context is saved." : "Introduction progress saved.");
    setBusy(false);
    return true;
  }, [announce, refresh]);

  const openGuide = useCallback(() => { setOpen(true); void refresh(); }, [refresh]);
  const closeGuide = useCallback(() => { setOpen(false); announce("Setup progress kept. You can continue whenever you’re ready."); }, [announce]);
  const suppressGuide = useCallback(() => {
    suppressionRef.current = true;
    setSuppressed(true);
    writeStorageFlag("cave:first-use:suppressed");
    setOpen(false);
    announce("Automatic setup prompts turned off.");
  }, [announce]);
  const ensureIntroduction = useCallback(() => {
    if (payloadRef.current?.state.step === "complete") return true;
    setOpen(true);
    announce("Choose an assistant, project and access before starting a run. Your draft is kept.", "assertive");
    return false;
  }, [announce]);

  const contextValue = useMemo<FirstUseContextValue>(
    () => ({
      payload,
      loaded,
      error,
      busy,
      open,
      openGuide,
      closeGuide,
      suppressGuide,
      suppressed,
      conversationUsed,
      refresh,
      verify,
      mutate,
      ensureIntroduction,
    }),
    [payload, loaded, error, busy, open, openGuide, closeGuide, suppressGuide, suppressed, conversationUsed, refresh, verify, mutate, ensureIntroduction],
  );

  return <FirstUseContext.Provider value={contextValue}>{children}</FirstUseContext.Provider>;
}

export function useFirstUse(): FirstUseContextValue {
  const context = useContext(FirstUseContext);
  if (!context) throw new Error("First-use guidance requires its workspace provider");
  return context;
}
