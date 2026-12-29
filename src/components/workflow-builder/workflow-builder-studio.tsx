"use client";

// The Workflow builder studio (#6821): a chat with a familiar on the left and
// the workflow it is drafting on the right. Opened from Routines' New menu or
// ⌘K while the Workflow builder preference is on. The chat is the ordinary
// chat router; the bridge context gives it the draft's context on each
// send and lets its flow-ops cards apply changes to this draft only.
//
// Narrow containers show one pane at a time behind Chat | Builder tabs. Both
// panes stay mounted, so a streaming reply keeps going while you look at the
// workflow.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import "@/styles/workflow-builder.css";
import { ChatRouter, type ChatRouterHandle } from "@/components/chat-router";
import { StandardSelect } from "@/components/ui/select";
import { FocusTrapOwnerHiddenContext } from "@/lib/use-focus-trap";
import { filterVisibleChatSessions } from "@/lib/chat-projects";
import { useChatSessionList } from "@/lib/use-chat-session-list";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { useOptionalConfirm } from "@/components/ui/confirm-dialog";
import { Tabs } from "@/components/ui/tabs";
import {
  browserBuilderStorage,
  discardBuilderDraft,
  newBuilderStore,
  openBuilderStore,
  type FlowBuilderStore,
} from "@/lib/flow/flow-builder-store";
import type { FlowDoc } from "@/lib/flow/flow-doc";
import { draftStatus } from "@/lib/flow/flow-builder-state";
import type { Familiar } from "@/lib/types";
import { FlowBuilderBridgeContext } from "./flow-builder-bridge";
import { WorkflowBuilderPane } from "./workflow-builder-pane";

export const WORKFLOW_BUILDER_COMPOSER_PREFIX = "cave:workflow-builder-composer:v1:";

/** Below this width the studio shows one pane at a time. */
const NARROW_PX = 760;

const STARTERS = [
  "When I run it, summarize my open pull requests and post the summary in chat.",
  "When a webhook arrives, classify the request and send urgent ones to me for review.",
  "Draft a workflow that collects this week's notes and writes a short status update.",
];

type Tab = "chat" | "builder";
type WorkflowStarter = { familiarId: string; prompt: string };

export type WorkflowBuilderStudioProps = {
  familiars: Familiar[];
  activeFamiliar: Familiar | null;
  familiarsLoaded: boolean;
  familiarsError: string | null;
  daemonRunning: boolean;
  /** A draft to reopen; otherwise the last draft, or a new one. */
  savedFlow?: FlowDoc;
  draftId?: string | null;
  onOpenRoutine: (id: string) => void;
  onExit: () => void;
  onRetryFamiliars: () => void;
  onStartCoven?: () => Promise<unknown>;
  onSessionsChanged: () => void;
  onSessionsDeleted: (sessionIds: readonly string[]) => void;
  onSlashFromChat: (command: string, args: string) => boolean;
  onOpenOnboarding: () => void;
  onOpenTask: (cardId: string) => void;
  onOpenUrl: (url: string) => void;
};

export function WorkflowBuilderStudio(props: WorkflowBuilderStudioProps) {
  const { familiars, activeFamiliar, draftId, onExit } = props;
  const { announce } = useAnnouncer();
  const confirm = useOptionalConfirm();
  const [store, setStore] = useState<FlowBuilderStore>(() =>
    openBuilderStore(browserBuilderStorage(), { draftId, savedFlow: props.savedFlow, familiarId: activeFamiliar?.id ?? null }),
  );
  const draft = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const [familiarId, setFamiliarId] = useState<string | null>(() => store.getMeta().familiarId ?? activeFamiliar?.id ?? null);
  const [tab, setTab] = useState<Tab>(props.savedFlow ? "builder" : "chat");
  const [narrow, setNarrow] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [starter, setStarter] = useState<WorkflowStarter | null>(null);
  // Remount the chat when the draft changes, so it reattaches to that draft's thread.
  const [chatGeneration, setChatGeneration] = useState(0);

  // Keep the draft on disk when the studio closes.
  useEffect(() => {
    store.flush();
    const check = () => store.checkCurrent();
    window.addEventListener("pagehide", store.flush);
    window.addEventListener("storage", check);
    return () => {
      window.removeEventListener("pagehide", store.flush);
      window.removeEventListener("storage", check);
      store.flush();
    };
  }, [store]);

  // Fall back to the workspace familiar once the roster arrives.
  useEffect(() => {
    if (!props.familiarsLoaded || props.familiarsError) return;
    if (familiarId && familiars.some((familiar) => familiar.id === familiarId)) return;
    const fallback = activeFamiliar?.id ?? familiars[0]?.id ?? null;
    if (!fallback) return;
    if (store.getMeta().familiarId !== fallback) store.setMeta({ familiarId: fallback, sessionId: null });
    if (fallback !== familiarId) setFamiliarId(fallback);
  }, [activeFamiliar, familiarId, familiars, props.familiarsLoaded, props.familiarsError, store]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setNarrow((entry?.contentRect.width ?? NARROW_PX) < NARROW_PX));
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  const familiar = useMemo(
    () => familiars.find((candidate) => candidate.id === familiarId) ?? activeFamiliar,
    [activeFamiliar, familiarId, familiars],
  );

  const replaceStore = useCallback((next: FlowBuilderStore) => {
    store.flush();
    setStore(next);
    setStarter(null);
    setChatGeneration((value) => value + 1);
  }, [store]);

  const startNewDraft = useCallback(() => {
    const storage = browserBuilderStorage();
    replaceStore(newBuilderStore(storage, { familiarId: familiar?.id ?? null, sessionId: null }));
    announce("Started a new workflow draft.");
  }, [announce, familiar, replaceStore]);

  const discardDraft = useCallback(async () => {
    const ok = confirm
      ? await confirm({
          title: "Discard this workflow draft?",
          body: "Your unsaved changes to this draft are removed from this device. A workflow you already saved is not deleted, and the chat stays in your history.",
          confirmLabel: "Discard draft",
          danger: true,
        })
      : true;
    if (!ok) return;
    const storage = browserBuilderStorage();
    const id = store.flowId;
    store.flush();
    if (store.checkCurrent()) discardBuilderDraft(storage, id);
    setStore(newBuilderStore(storage, { familiarId: familiar?.id ?? null, sessionId: null }));
    setStarter(null);
    setChatGeneration((value) => value + 1);
    announce("Discarded the draft and started a new one.");
  }, [announce, confirm, familiar, store]);

  const sendStarter = (prompt: string) => {
    if (!familiar) return;
    setStarter({ familiarId: familiar.id, prompt });
    setTab("chat");
  };

  return (
    <FlowBuilderBridgeContext.Provider value={store}>
      <div ref={rootRef} className="wfb-studio" data-narrow={narrow || undefined}>
        <header className="wfb-studio__bar">
          <Button size="sm" variant="ghost" leadingIcon="ph:arrow-left" onClick={onExit}>
            Routines
          </Button>
          <h2 className="wfb-studio__title">Workflow builder</h2>
          {narrow ? (
            <Tabs<Tab>
              className="wfb-studio__tabs"
              variant="segment"
              size="sm"
              ariaLabel="Workflow builder panes"
              idPrefix="wfb-studio"
              value={tab}
              onChange={setTab}
              items={[
                { id: "chat", label: "Chat", icon: "ph:chats" },
                { id: "builder", label: "Workflow", icon: "ph:tree-structure" },
              ]}
            />
          ) : null}
        </header>
        {props.savedFlow?.id === store.flowId && draftStatus(draft) !== "saved" ? (
          <p role="status">Showing your local workflow edits. The saved copy stays available until you save again.</p>
        ) : null}
        <div className="wfb-studio__split">
          <div
            className="wfb-studio__chat"
            id={narrow ? "wfb-studio-panel-chat" : undefined}
            role={narrow ? "tabpanel" : undefined}
            aria-labelledby={narrow ? "wfb-studio-tab-chat" : undefined}
            hidden={narrow && tab !== "chat"}
          >
            {familiars.length > 1 ? (
              <div className="wfb-studio__chat-familiar">
                <StandardSelect
                  label="Acting familiar"
                  value={familiar?.id ?? ""}
                  options={familiars.map((candidate) => ({ value: candidate.id, label: candidate.display_name }))}
                  onChange={(id) => {
                    setStarter(null);
                    setFamiliarId(id);
                    store.setMeta({ familiarId: id, sessionId: null });
                  }}
                />
              </div>
            ) : null}
            <FocusTrapOwnerHiddenContext.Provider value={narrow && tab !== "chat"}>
              <WorkflowBuilderChat
                key={`${store.flowId}:${chatGeneration}:${familiar?.id ?? ""}`}
                props={props}
                store={store}
                familiar={familiar}
                starter={starter}
              />
            </FocusTrapOwnerHiddenContext.Provider>
          </div>
          <div
            className="wfb-studio__builder"
            id={narrow ? "wfb-studio-panel-builder" : undefined}
            role={narrow ? "tabpanel" : undefined}
            aria-labelledby={narrow ? "wfb-studio-tab-builder" : undefined}
            hidden={narrow && tab !== "builder"}
          >
            <WorkflowBuilderPane
              key={store.flowId}
              store={store}
              familiars={familiars}
              onOpenRoutine={props.onOpenRoutine}
              onNewDraft={startNewDraft}
              onKeepCopy={() => {
                const copy = newBuilderStore(browserBuilderStorage(), { familiarId: familiar?.id ?? null, sessionId: null });
                const { nodes, edges, name } = store.getState().doc;
                copy.dispatch({ type: "edit", next: { ...copy.getState().doc, nodes, edges, name: name + " (copy)" }, label: "Copied workflow", nodeIds: nodes.map(node => node.id) });
                copy.flush();
                replaceStore(copy);
                announce("Kept your edits in a new draft.");
              }}
              onDiscardDraft={() => void discardDraft()}
              starters={STARTERS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="wfb-coach__starter focus-ring"
                  disabled={!familiar}
                  onClick={() => sendStarter(prompt)}
                >
                  {prompt}
                </button>
              ))}
            />
          </div>
        </div>
      </div>
    </FlowBuilderBridgeContext.Provider>
  );
}

function WorkflowBuilderChat({
  props,
  store,
  familiar,
  starter,
}: {
  props: WorkflowBuilderStudioProps;
  store: FlowBuilderStore;
  familiar: Familiar | null;
  starter: WorkflowStarter | null;
}) {
  const chats = useChatSessionList(familiar?.id ?? null, { enabled: Boolean(familiar) });
  const saved = store.getMeta();
  const [initialSessionId] = useState(() => saved.familiarId === familiar?.id ? saved.sessionId : null);
  const initialized = useRef(false);
  const consumedStarter = useRef<typeof starter>(null);
  const chatRef = useRef<ChatRouterHandle | null>(null);
  useEffect(() => {
    const router = chatRef.current;
    if (!router || !familiar) return;
    if (starter?.familiarId === familiar.id && consumedStarter.current !== starter) {
      consumedStarter.current = starter;
      initialized.current = true;
      router.newChat(undefined, starter.prompt, familiar.id);
      return;
    }
    if (initialized.current || !chats.loaded || chats.error) return;
    initialized.current = true;
    const eligible = filterVisibleChatSessions(chats.sessions, familiar.id);
    if (initialSessionId && eligible.some((session) => session.id === initialSessionId)) {
      router.openSession(initialSessionId, undefined, undefined, familiar.id);
    } else {
      router.newChat(undefined, undefined, familiar.id);
      if (initialSessionId) store.setMeta({ sessionId: null });
    }
  }, [chats.error, chats.loaded, chats.sessions, familiar, initialSessionId, starter, store]);
  const refresh = () => {
    void chats.refresh({ fresh: true });
    props.onSessionsChanged();
  };

  return (
    <ChatRouter
      handleRef={chatRef}
      familiar={familiar}
      familiars={familiar ? [familiar] : []}
      sessions={chats.sessions}
      sessionsLoaded={chats.loaded}
      sessionsError={chats.error}
      familiarsLoaded={props.familiarsLoaded}
      familiarsError={props.familiarsError}
      daemonRunning={props.daemonRunning}
      composerDraftKey={`${WORKFLOW_BUILDER_COMPOSER_PREFIX}${store.flowId}:${familiar?.id ?? ""}`}
      onActiveSessionChange={(sessionId) => {
        if (sessionId) store.setMeta({ sessionId });
      }}
      onRetryFamiliars={props.onRetryFamiliars}
      onStartCoven={props.onStartCoven}
      onSessionStarted={refresh}
      onSessionsChanged={refresh}
      onSessionsDeleted={(ids) => {
        chats.removeSessions(ids);
        props.onSessionsDeleted(ids);
        refresh();
      }}
      onSessionRemoved={(id) => {
        if (id === store.getMeta().sessionId) store.setMeta({ sessionId: null });
      }}
      onSlashFromChat={props.onSlashFromChat}
      onOpenOnboarding={props.onOpenOnboarding}
      onOpenTask={props.onOpenTask}
      onOpenUrl={props.onOpenUrl}
      activeFamiliarId={familiar?.id}
      compact
    />
  );
}
