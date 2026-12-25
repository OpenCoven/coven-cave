"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  chatSpeedKey,
  readChatSpeed,
  speedPickFor,
  speedReset,
  writeChatSpeed,
  type ChatSpeed,
  type ChatSpeedPick,
} from "./chat-speed.ts";

const CHAT_SPEED_CHANGED_EVENT = "cave:chat-speed-changed";

const browserStorage = () => {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
};

type Held = { familiarId: string | null; sessionId: string | null; pick: ChatSpeedPick | null };
type Reported = { familiarId: string | null; sessionIds: (string | null)[]; speed: ChatSpeed | null };

/**
 * One chat's speed (#7104): Standard until the person picks another, kept for
 * that chat alone, and used only while its model lists it. A chat whose model
 * stops listing the picked speed goes back to Standard, and `notice` says so.
 */
export function useChatSpeed(familiarId: string | null, sessionId: string | null) {
  const [held, setHeld] = useState<Held>(() => ({ familiarId, sessionId, pick: readChatSpeed(browserStorage(), sessionId) }));
  const [reported, setReported] = useState<Reported | null>(null);
  const [notice, setNotice] = useState<{ familiarId: string | null; sessionId: string | null; text: string } | null>(null);

  const pick = useMemo(
    () => held.familiarId === familiarId && held.sessionId === sessionId
      ? held.pick
      : readChatSpeed(browserStorage(), sessionId),
    [familiarId, held, sessionId],
  );
  // Forget the chat just left, so its draft's speed can't reach the next one.
  useEffect(() => {
    setHeld((current) => current.familiarId === familiarId && current.sessionId === sessionId
      ? current
      : { familiarId, sessionId, pick: readChatSpeed(browserStorage(), sessionId) });
  }, [familiarId, sessionId]);
  // Undefined until this chat's own model has answered: another chat's answer
  // must never decide this one's speed.
  const speed = reported && reported.familiarId === familiarId && reported.sessionIds.includes(sessionId)
    ? reported.speed
    : undefined;
  const value = speedPickFor(speed, pick?.value)?.value ?? null;

  // Sends and stream handlers outlive the render that made them.
  const latest = useRef({ familiarId, sessionId, pick, value });
  latest.current = { familiarId, sessionId, pick, value };

  const keep = useCallback((next: ChatSpeedPick | null) => {
    if (sessionId) writeChatSpeed(browserStorage(), sessionId, next);
    setHeld({ familiarId, sessionId, pick: next });
    if (sessionId) window.dispatchEvent(new CustomEvent(CHAT_SPEED_CHANGED_EVENT, { detail: { sessionId, pick: next } }));
  }, [familiarId, sessionId]);

  const choose = useCallback((next: string | null) => {
    const option = speedPickFor(speed, next);
    keep(option ? { value: option.value, label: option.label } : null);
    setNotice(null);
  }, [keep, speed]);

  /** What the model-state route says this chat's model offers. Undefined: unknown. */
  const report = useCallback((next: ChatSpeed | null | undefined) => {
    setReported(next === undefined ? null : { familiarId, sessionIds: [sessionId], speed: next });
  }, [familiarId, sessionId]);

  /** A new chat's speed follows it onto the session its first message starts. */
  const adopt = useCallback((newSessionId: string) => {
    const draft = latest.current;
    if (draft.sessionId !== null) return;
    if (draft.pick) writeChatSpeed(browserStorage(), newSessionId, draft.pick);
    setReported((current) => current?.sessionIds.includes(null)
      ? { ...current, sessionIds: [...current.sessionIds, newSessionId] }
      : current);
  }, []);

  /** Back to Standard for a chat that hasn't started. */
  const clearDraft = useCallback(() => {
    setHeld((current) => current.sessionId === null && current.pick ? { ...current, pick: null } : current);
    setNotice(null);
  }, []);

  useEffect(() => {
    const text = speedReset(speed, pick);
    if (!text) return;
    keep(null);
    setNotice({ familiarId, sessionId, text });
  }, [familiarId, keep, pick, sessionId, speed]);

  // The same chat can be open in the dock and in its own window.
  useEffect(() => {
    if (!sessionId) return;
    const onChanged = (event: Event) => {
      const changed = (event as CustomEvent<{ sessionId: string; pick: ChatSpeedPick | null }>).detail;
      if (changed.sessionId === sessionId) setHeld({ familiarId, sessionId, pick: changed.pick });
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === chatSpeedKey(sessionId)) setHeld({ familiarId, sessionId, pick: readChatSpeed(browserStorage(), sessionId) });
    };
    window.addEventListener(CHAT_SPEED_CHANGED_EVENT, onChanged);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CHAT_SPEED_CHANGED_EVENT, onChanged);
      window.removeEventListener("storage", onStorage);
    };
  }, [familiarId, sessionId]);

  return {
    speed,
    value,
    /** The current value for a send that started in an earlier render. */
    current: useCallback(() => latest.current.value, []),
    choose,
    report,
    adopt,
    clearDraft,
    notice: notice && notice.familiarId === familiarId && notice.sessionId === sessionId ? notice.text : null,
    dismissNotice: useCallback(() => setNotice(null), []),
  };
}
