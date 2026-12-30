"use client";

import type { ComposerOptionSection } from "@/components/composer-options-menu";
import "@/styles/chat-unrestricted.css";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AccessRow } from "@/components/chat-access-bar";
import { Button } from "@/components/ui/button";
import { useOptionalConfirm } from "@/components/ui/confirm-dialog";
import { useAnnouncer } from "@/components/ui/live-region";
import { isLoopbackHostname } from "@/lib/open-system-browser";

const noChanges = () => () => {};
const onThisComputer = () => isLoopbackHostname(globalThis.location?.hostname ?? "");

type UnrestrictedChat = {
  familiarId: string;
  familiarName: string;
  harness: string | null;
  projectRoot: string | null;
  host: string;
  sessionId: string | null;
  draftKey: string;
  /** This is a direct chat, not remote, with a runtime that has the mode. */
  allowed: boolean;
  /** The runtime and project are loaded. Asking earlier would name a chat that is
   * about to change, and the question would close by itself. */
  ready: boolean;
};

/**
 * Unrestricted access for one chat (#7178).
 *
 * It lives only here, in memory: never in composer preferences, a queued
 * message or a saved chat. Any change to the chat, familiar, runtime, project
 * or host ends it, and it has to be confirmed again.
 */
export function useUnrestrictedAccess({ familiarId, familiarName, harness, projectRoot, host, sessionId, draftKey, allowed: chatAllows, ready }: UnrestrictedChat) {
  const confirm = useOptionalConfirm();
  // A phone opens Cave through another address. Window width says nothing.
  const local = useSyncExternalStore(noChanges, onThisComputer, () => false);
  const allowed = chatAllows && local;
  const { announce } = useAnnouncer();
  const context = JSON.stringify([familiarId, harness, projectRoot, host]);
  const key = JSON.stringify([context, sessionId ?? draftKey]);
  const [confirmedKey, setConfirmedKey] = useState<string | null>(null);
  // The chat id this chat's own first message was given.
  const minted = useRef<{ sessionId: string; context: string } | null>(null);
  const question = useRef<AbortController | null>(null);
  const active = allowed && confirmedKey === key;

  useEffect(() => {
    const own = minted.current;
    minted.current = null;
    const same = allowed && own !== null && own.sessionId === sessionId && own.context === context;
    setConfirmedKey((previous) => (previous !== null && same ? key : null));
    return () => question.current?.abort();
  }, [key, allowed, sessionId, context]);

  async function request() {
    // With nobody to ask, it stays off.
    if (!allowed || !ready || active || !confirm) return;
    question.current?.abort();
    const asked = new AbortController();
    question.current = asked;
    const yes = await confirm({
      signal: asked.signal,
      danger: true,
      title: `Turn on Unrestricted for ${familiarName}?`,
      body: `In this chat, ${familiarName} will be able to run any command and change files outside its projects without asking you, including Cave’s private data. Cave tells ${familiarName} to stay in its projects, but nothing stops it. Unrestricted ends when you turn it off, open another chat, or change this chat’s project or runtime.`,
      confirmLabel: "Turn on Unrestricted",
    });
    if (!yes || asked.signal.aborted) return;
    setConfirmedKey(key);
    announce(`Unrestricted is on for this chat with ${familiarName}.`, "assertive");
  }

  return {
    active,
    offered: allowed && (ready || active),
    request: () => void request(),
    clear: () => setConfirmedKey(null),
    /** A new chat's first message was given this id: it's still the same chat. */
    adopt: (newSessionId: string) => {
      if (active) minted.current = { sessionId: newSessionId, context };
    },
  };
}

/** Adds Unrestricted to the Access menu. Picking anything else turns it off. */
export function withUnrestrictedOption(
  sections: ComposerOptionSection[],
  { active, offered, request, clear }: Pick<ReturnType<typeof useUnrestrictedAccess>, "active" | "offered" | "request" | "clear">,
  busy: boolean,
): ComposerOptionSection[] {
  return sections.map((section) => section.id !== "access" ? section : {
    ...section,
    value: active ? "unrestricted" : section.value,
    options: [...section.options, ...(offered ? [{ value: "unrestricted", label: "Unrestricted (YOLO)", disabled: busy }] : [])],
    onChange: (value: string) => {
      if (value === "unrestricted") {
        if (!busy) request();
        return;
      }
      clear();
      section.onChange(value);
    },
  });
}

/** Stays above the message box for as long as Unrestricted is on. */
export function UnrestrictedBanner({ familiarName, busy, onEnd }: { familiarName: string; busy: boolean; onEnd: () => void }) {
  return (
    <div className="chat-access-question chat-unrestricted" role="group" aria-label="Unrestricted access">
      <div className="chat-access-row">
        <AccessRow
          icon="ph:warning"
          title="Unrestricted (YOLO)"
          actions={<Button size="sm" variant="secondary" onClick={onEnd}>Return to Build</Button>}
        >
          <p className="chat-access-text">
            {familiarName} can run any command and change files outside this chat’s project without asking.
            {busy ? " You can send your next message when this reply finishes." : null}
          </p>
        </AccessRow>
      </div>
    </div>
  );
}
